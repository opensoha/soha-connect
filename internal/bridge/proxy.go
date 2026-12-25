package bridge

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/opensoha/soha-connect/internal/auth"
	"github.com/opensoha/soha-connect/internal/cleanup"
	appconfig "github.com/opensoha/soha-connect/internal/config"
	"github.com/opensoha/soha-connect/internal/desktop"
	"github.com/opensoha/soha-connect/internal/inventory"
	"github.com/opensoha/soha-connect/internal/logging"
	"github.com/zalando/go-keyring"
)

const (
	apiPrefix                      = "/api/v1"
	hostPrefix                     = "/app/v1"
	wailsRequestBodyHeader         = "X-Soha-App-Body"
	maxWailsRequestBodySize        = 64 << 10
	connectionProbeMaxResponseSize = 1 << 20
	proxyJSONMaxRequestSize        = 1 << 20
)

type connectionStatus string

const (
	connectionOnline       connectionStatus = "online"
	connectionNotReady     connectionStatus = "not_ready"
	connectionOffline      connectionStatus = "offline"
	connectionTLSError     connectionStatus = "tls_error"
	connectionIncompatible connectionStatus = "incompatible"
)

type connectionCheck struct {
	Status    connectionStatus `json:"status"`
	ServerURL string           `json:"serverUrl"`
	Code      string           `json:"code,omitempty"`
}

type AppInfo struct {
	Name            string                 `json:"name"`
	Version         string                 `json:"version"`
	Platform        string                 `json:"platform"`
	Arch            string                 `json:"arch"`
	DeviceID        string                 `json:"deviceId,omitempty"`
	Hostname        string                 `json:"hostname,omitempty"`
	DeviceType      string                 `json:"deviceType,omitempty"`
	ReportedFacts   *inventory.DeviceFacts `json:"reportedFacts,omitempty"`
	LogDirectory    string                 `json:"logDirectory"`
	UpdateSupported bool                   `json:"updateSupported"`
	UpdateState     string                 `json:"updateState,omitempty"`
}

type hostState struct {
	ServerURL            string                      `json:"serverUrl"`
	ConfigurationSource  string                      `json:"configurationSource"`
	ManagedByEnvironment bool                        `json:"managedByEnvironment"`
	HostedAllocation     *appconfig.AllocationStatus `json:"hostedAllocation,omitempty"`
	App                  AppInfo                     `json:"app"`
}

type Host struct {
	static               http.Handler
	proxy                *httputil.ReverseProxy
	target               atomic.Pointer[url.URL]
	client               *http.Client
	config               *appconfig.Store
	locked               bool
	appInfo              AppInfo
	stateMu              sync.RWMutex
	source               string
	pendingMu            sync.Mutex
	pending              *url.URL
	pendingCode          string
	sessionMu            sync.Mutex
	nativeScope          nativeUIScope
	credentialsBlocked   atomic.Bool
	credentialKeyring    keyring.Keyring
	desktopAuthMu        sync.Mutex
	pendingDeviceGrant   *pendingDeviceGrant
	endpointOnboardingMu sync.Mutex
	networkDisabled      bool
	desktopAuthTimeout   time.Duration
	rendererReady        sync.Once
	nativeMu             sync.RWMutex
	trayStateUpdate      func(desktop.TrayState)
	globalShortcut       *desktop.GlobalShortcutController
	windowControls       desktop.WindowControls
	openLogDirectory     func() error
	openBrowserURL       func(string) error
	runtimeAPI           http.Handler
	nativeRuntime        *appRuntime
	presetURL            string
	hostedAllocatorURL   string
	hostedMu             sync.Mutex
	hostedAllocation     *appconfig.AllocationStatus

	softwareInstallCtx    context.Context
	cancelSoftwareInstall context.CancelFunc
}

type proxyTargetContextKey struct{}

func newAppHost(
	static http.Handler,
	rawServerURL string,
	config *appconfig.Store,
	locked bool,
	source string,
	info AppInfo,
	credentialKeyring keyring.Keyring,
) (*Host, error) {
	normalized, err := appconfig.NormalizeServerURL(rawServerURL)
	if err != nil {
		return nil, fmt.Errorf("invalid SOHA_SERVER_URL: %w", err)
	}
	target, err := url.Parse(normalized)
	if err != nil {
		return nil, fmt.Errorf("parse normalized server URL: %w", err)
	}

	host := &Host{
		static:             static,
		client:             newHostHTTPClient(),
		config:             config,
		locked:             locked,
		appInfo:            info,
		source:             source,
		credentialKeyring:  credentialKeyring,
		desktopAuthTimeout: auth.DefaultTimeout,
	}
	epoch, err := nativeUIProcessEpoch()
	if err != nil {
		return nil, err
	}
	host.nativeScope = nativeUIScope{ServerURL: normalized, Epoch: epoch, Generation: 1}
	host.target.Store(target)
	host.proxy = host.newReverseProxy()
	return host, nil
}

func newHostHTTPClient() *http.Client {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ResponseHeaderTimeout = 6 * time.Second
	transport.TLSHandshakeTimeout = 6 * time.Second
	return &http.Client{
		Transport: transport,
		Timeout:   8 * time.Second,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

func (h *Host) ServeHTTP(writer http.ResponseWriter, request *http.Request) {
	isAppRequest := request.URL.Path == apiPrefix || strings.HasPrefix(request.URL.Path, apiPrefix+"/") ||
		request.URL.Path == hostPrefix || strings.HasPrefix(request.URL.Path, hostPrefix+"/")
	if isAppRequest {
		requestID := auth.NewRequestID()
		request.Header.Set("X-Request-ID", requestID)
		writer.Header().Set("X-Request-ID", requestID)
		if err := restoreWailsRequestBody(request); err != nil {
			writeError(writer, http.StatusBadRequest, "invalid_request_body", "Request body is invalid")
			return
		}
	}
	switch {
	case request.URL.Path == hostPrefix+"/state":
		h.handleState(writer, request)
	case request.URL.Path == hostPrefix+"/connections/check":
		h.handleConnectionCheck(writer, request)
	case request.URL.Path == hostPrefix+"/connections/switch":
		h.handleConnectionSwitch(writer, request)
	case request.URL.Path == hostPrefix+"/connections/configure":
		h.handleConnectionConfigure(writer, request)
	case request.URL.Path == hostPrefix+"/connections/activate":
		h.handleConnectionActivate(writer, request)
	case request.URL.Path == hostPrefix+"/connections/reset":
		h.handleConnectionReset(writer, request)
	case request.URL.Path == hostPrefix+"/hosted-allocation/retry":
		h.handleHostedAllocationRetry(writer, request)
	case request.URL.Path == hostPrefix+"/session/clear":
		h.handleSessionClear(writer, request)
	case request.URL.Path == hostPrefix+"/logs/open":
		h.handleOpenLogDirectory(writer, request)
	case request.URL.Path == hostPrefix+"/host/tray-state":
		h.handleTrayState(writer, request)
	case request.URL.Path == hostPrefix+"/host/global-shortcut":
		h.handleGlobalShortcut(writer, request)
	case request.URL.Path == windowControlsPrefix+"/state":
		h.handleWindowState(writer, request)
	case request.URL.Path == windowControlsPrefix+"/minimize",
		request.URL.Path == windowControlsPrefix+"/toggle-maximize",
		request.URL.Path == windowControlsPrefix+"/close":
		h.handleWindowAction(writer, request)
	case request.URL.Path == hostPrefix+"/browser/open":
		h.handleOpenBrowser(writer, request)
	case request.URL.Path == hostPrefix+"/auth/desktop/start":
		h.handleDesktopAuth(writer, request)
	case request.URL.Path == hostPrefix+"/auth/device/start":
		h.handleDeviceAuthStart(writer, request)
	case request.URL.Path == hostPrefix+"/auth/device/poll":
		h.handleDeviceAuthPoll(writer, request)
	case request.URL.Path == hostPrefix+"/auth/device/cancel":
		h.handleDeviceAuthCancel(writer, request)
	case request.URL.Path == hostPrefix+"/network/onboarding":
		h.handleEndpointOnboarding(writer, request)
	case request.URL.Path == hostPrefix || strings.HasPrefix(request.URL.Path, hostPrefix+"/"):
		if !isTrustedAppRequest(request) {
			writeError(writer, http.StatusForbidden, "untrusted_origin", "Request origin is not allowed")
			return
		}
		h.nativeMu.RLock()
		runtimeAPI := h.runtimeAPI
		h.nativeMu.RUnlock()
		if runtimeAPI == nil {
			writeError(writer, http.StatusNotFound, "runtime_not_found", "Desktop runtime endpoint is unavailable")
			return
		}
		runtimeAPI.ServeHTTP(writer, request)
	case request.URL.Path == apiPrefix || strings.HasPrefix(request.URL.Path, apiPrefix+"/"):
		h.handleAPI(writer, request)
	default:
		setStaticSecurityHeaders(writer.Header())
		h.static.ServeHTTP(writer, request)
	}
}

func restoreWailsRequestBody(request *http.Request) error {
	encoded := request.Header.Get(wailsRequestBodyHeader)
	if encoded == "" {
		return nil
	}
	request.Header.Del(wailsRequestBodyHeader)
	if len(encoded) > maxWailsRequestBodySize*3 {
		return errors.New("encoded request body is too large")
	}
	body, err := url.PathUnescape(encoded)
	if err != nil {
		return fmt.Errorf("decode request body: %w", err)
	}
	if len(body) > maxWailsRequestBodySize {
		return errors.New("request body is too large")
	}
	request.Body = io.NopCloser(strings.NewReader(body))
	request.ContentLength = int64(len(body))
	return nil
}

func (h *Host) SetOpenLogDirectory(open func() error) {
	h.nativeMu.Lock()
	h.openLogDirectory = open
	h.nativeMu.Unlock()
}

func (h *Host) SetOpenBrowserURL(open func(string) error) {
	h.nativeMu.Lock()
	h.openBrowserURL = open
	h.nativeMu.Unlock()
}

func (h *Host) setTrayStateUpdate(update func(desktop.TrayState)) {
	h.nativeMu.Lock()
	h.trayStateUpdate = update
	h.nativeMu.Unlock()
}

func (h *Host) setGlobalShortcut(controller *desktop.GlobalShortcutController) {
	h.nativeMu.Lock()
	h.globalShortcut = controller
	h.nativeMu.Unlock()
}

func (h *Host) setRuntimeAPI(runtimeAPI http.Handler) {
	h.nativeMu.Lock()
	h.runtimeAPI = runtimeAPI
	h.nativeMu.Unlock()
}

func (h *Host) UpdateReportedFacts(deviceType string, facts inventory.DeviceFacts) {
	snapshot := facts
	h.stateMu.Lock()
	if deviceType != "" {
		h.appInfo.DeviceType = deviceType
	}
	h.appInfo.ReportedFacts = &snapshot
	h.stateMu.Unlock()
}

func (h *Host) currentState() hostState {
	h.stateMu.RLock()
	source := h.source
	info := h.appInfo
	h.stateMu.RUnlock()
	h.nativeMu.RLock()
	runtimeAPI := h.runtimeAPI
	h.nativeMu.RUnlock()
	if runtimeHandler, ok := runtimeAPI.(*appRuntime); ok && runtimeHandler.updater != nil {
		info.UpdateState = string(runtimeHandler.updater.State())
	}
	return hostState{
		ServerURL:            h.target.Load().String(),
		ConfigurationSource:  source,
		ManagedByEnvironment: h.locked,
		HostedAllocation:     h.hostedAllocationSnapshot(),
		App:                  info,
	}
}

func (h *Host) hostedAllocationSnapshot() *appconfig.AllocationStatus {
	h.hostedMu.Lock()
	defer h.hostedMu.Unlock()
	if h.hostedAllocation == nil {
		return nil
	}
	status := *h.hostedAllocation
	return &status
}

func (h *Host) hasPendingSwitch() bool {
	h.pendingMu.Lock()
	defer h.pendingMu.Unlock()
	return h.pending != nil
}

func isNativeAuthOnlyPath(rawPath string) bool {
	clean := path.Clean(rawPath)
	return strings.HasPrefix(clean, apiPrefix+"/auth/cli/device-")
}

func (h *Host) handleAPI(writer http.ResponseWriter, request *http.Request) {
	if !isTrustedAppRequest(request) {
		writeError(writer, http.StatusForbidden, "untrusted_origin", "Request origin is not allowed")
		return
	}
	if isNativeEndpointOnboardingPath(request.URL.Path) {
		writeError(writer, http.StatusForbidden, "endpoint_onboarding_native_only", "Endpoint onboarding uses the native service")
		return
	}
	if isNativeAuthOnlyPath(request.URL.Path) {
		writeError(writer, http.StatusForbidden, "auth_native_only", "Native authentication uses the host API")
		return
	}
	h.sessionMu.Lock()
	target, generation := h.target.Load(), h.nativeScope.Generation
	h.sessionMu.Unlock()
	if h.hasPendingSwitch() {
		writeError(writer, http.StatusServiceUnavailable, "server_switch_pending", "Server switch is pending")
		return
	}
	mediaType, _, _ := mime.ParseMediaType(request.Header.Get("Content-Type"))
	if request.Body != nil && mediaType == "application/json" {
		payload, err := io.ReadAll(io.LimitReader(request.Body, proxyJSONMaxRequestSize+1))
		if err != nil {
			writeError(writer, http.StatusBadRequest, "invalid_request", "Unable to read request body")
			return
		}
		if len(payload) > proxyJSONMaxRequestSize {
			writeError(writer, http.StatusRequestEntityTooLarge, "payload_too_large", "Request body exceeds the desktop limit")
			return
		}
		_ = request.Body.Close()
		request.Body = io.NopCloser(bytes.NewReader(payload))
		request.ContentLength = int64(len(payload))
		request.TransferEncoding = nil
	}
	request = request.WithContext(context.WithValue(request.Context(), proxyTargetContextKey{}, target))
	request = request.WithContext(context.WithValue(request.Context(), authGenerationContextKey{}, generation))
	h.proxy.ServeHTTP(writer, request)
}

func (h *Host) handleState(writer http.ResponseWriter, request *http.Request) {
	if !isTrustedAppRequest(request) {
		writeError(writer, http.StatusForbidden, "untrusted_origin", "Request origin is not allowed")
		return
	}
	if request.Method != http.MethodGet {
		writeMethodNotAllowed(writer, http.MethodGet)
		return
	}
	if request.Header.Get("X-Wails-Window-Id") != "" {
		h.rendererReady.Do(func() {
			logging.Log.Info("renderer ready", "component", "renderer", "event", "app.renderer.ready")
		})
	}
	writeData(writer, http.StatusOK, h.currentState())
}

type serverURLRequest struct {
	ServerURL string `json:"serverUrl"`
}

func (h *Host) handleConnectionCheck(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	var input serverURLRequest
	if err := decodeRequestJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, "invalid_request", "A valid server URL is required")
		return
	}
	check := h.checkServer(request.Context(), input.ServerURL)
	writeData(writer, http.StatusOK, check)
}

type pendingSwitch struct {
	ActivationToken string          `json:"activationToken"`
	Connection      connectionCheck `json:"connection"`
}

func (h *Host) handleConnectionSwitch(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	if h.locked {
		writeError(writer, http.StatusConflict, "configuration_managed", "Server URL is managed by the environment")
		return
	}
	if h.config == nil {
		writeError(writer, http.StatusNotImplemented, "configuration_unavailable", "Server configuration is unavailable")
		return
	}
	oldTarget := h.target.Load()

	var input serverURLRequest
	if err := decodeRequestJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, "invalid_request", "A valid server URL is required")
		return
	}
	check := h.checkServer(request.Context(), input.ServerURL)
	if check.Code == "invalid_server_url" {
		writeData(writer, http.StatusUnprocessableEntity, check)
		return
	}
	target, err := url.Parse(check.ServerURL)
	if err != nil {
		writeError(writer, http.StatusBadRequest, "invalid_server_url", "Server URL is invalid")
		return
	}
	activationToken, err := auth.RandomToken(24)
	if err != nil {
		writeError(writer, http.StatusInternalServerError, "host_unavailable", "Unable to prepare server switch")
		return
	}

	h.pendingMu.Lock()
	if h.pending != nil || oldTarget != h.target.Load() {
		h.pendingMu.Unlock()
		writeError(writer, http.StatusConflict, "server_switch_pending", "A server switch is already pending")
		return
	}
	h.sessionMu.Lock()
	h.pending = target
	h.pendingCode = activationToken
	h.invalidateNativeUIScopeLocked()
	h.sessionMu.Unlock()
	h.pendingMu.Unlock()
	h.publishNativeUIScope()
	h.logoutOldServer(request, oldTarget)
	h.deleteRefreshCredential(oldTarget)
	clearAuthCookies(writer, auth.RequiresSecureCookies(oldTarget))
	writeData(writer, http.StatusOK, pendingSwitch{
		ActivationToken: activationToken,
		Connection:      check,
	})
}

type activationRequest struct {
	ActivationToken string `json:"activationToken"`
}

func (h *Host) handleConnectionActivate(writer http.ResponseWriter, request *http.Request) {
	defer h.publishNativeUIScope()
	if !validateHostMutation(writer, request) {
		return
	}
	var input activationRequest
	if err := decodeRequestJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, "invalid_request", "Activation token is required")
		return
	}

	h.pendingMu.Lock()
	defer h.pendingMu.Unlock()
	if h.pending == nil || !auth.ConstantTimeEqual(input.ActivationToken, h.pendingCode) {
		writeError(writer, http.StatusConflict, "switch_not_pending", "No matching server switch is pending")
		return
	}
	h.sessionMu.Lock()
	defer h.sessionMu.Unlock()
	oldTarget := h.target.Load()
	if err := h.config.Save(h.pending.String(), true); err != nil {
		h.credentialsBlocked.Store(true)
		h.pending = nil
		h.pendingCode = ""
		clearAuthCookies(writer, auth.RequiresSecureCookies(oldTarget))
		writeError(writer, http.StatusInternalServerError, "configuration_write_failed", "Unable to save server configuration")
		return
	}
	h.credentialsBlocked.Store(true)
	h.target.Store(h.pending)
	h.nativeScope.ServerURL = h.pending.String()
	h.advanceNativeUIScopeGenerationLocked()
	h.pending = nil
	h.pendingCode = ""
	h.stateMu.Lock()
	h.source = "saved"
	h.stateMu.Unlock()
	clearAuthCookies(writer, auth.RequiresSecureCookies(oldTarget))
	writeData(writer, http.StatusOK, h.currentState())
}

func (h *Host) handleSessionClear(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	h.blockSession(h.target.Load(), "")
	clearAuthCookies(writer, auth.RequiresSecureCookies(h.target.Load()))
	writeData(writer, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *Host) handleTrayState(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	var input *desktop.TrayState
	if err := decodeRequestJSON(request, &input); err != nil || input == nil {
		writeError(writer, http.StatusBadRequest, "invalid_request", "Request body must be a tray state JSON object")
		return
	}
	h.nativeMu.RLock()
	update := h.trayStateUpdate
	h.nativeMu.RUnlock()
	if update != nil {
		update(*input)
	}
	writeData(writer, http.StatusOK, map[string]string{"status": "updated"})
}

func (h *Host) handleGlobalShortcut(writer http.ResponseWriter, request *http.Request) {
	if !isTrustedAppRequest(request) {
		writeError(writer, http.StatusForbidden, "untrusted_origin", "Request origin is not allowed")
		return
	}
	h.nativeMu.RLock()
	ctrl := h.globalShortcut
	h.nativeMu.RUnlock()
	switch request.Method {
	case http.MethodGet:
		if ctrl == nil {
			writeData(writer, http.StatusOK, desktop.GlobalShortcutState{Supported: false})
			return
		}
		writeData(writer, http.StatusOK, ctrl.State())
	case http.MethodPost:
		if !validateHostMutation(writer, request) {
			return
		}
		var input *struct {
			Accelerator string `json:"accelerator"`
		}
		if err := decodeRequestJSON(request, &input); err != nil || input == nil {
			writeError(writer, http.StatusBadRequest, "invalid_request", "Request body must be a global shortcut JSON object")
			return
		}
		if _, err := desktop.NormalizeGlobalAccelerator(input.Accelerator); err != nil {
			writeError(writer, http.StatusBadRequest, "invalid_shortcut", err.Error())
			return
		}
		if ctrl == nil {
			writeData(writer, http.StatusOK, desktop.GlobalShortcutState{Supported: false})
			return
		}
		state, err := ctrl.Set(input.Accelerator)
		if err != nil {
			writeError(writer, http.StatusConflict, "shortcut_conflict", err.Error())
			return
		}
		writeData(writer, http.StatusOK, state)
	default:
		writeError(writer, http.StatusMethodNotAllowed, "method_not_allowed", "Method is not allowed")
	}
}

func (h *Host) handleOpenLogDirectory(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	var input struct{}
	if err := decodeRequestJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, "invalid_request", "Request body must be an empty JSON object")
		return
	}
	h.nativeMu.RLock()
	open := h.openLogDirectory
	h.nativeMu.RUnlock()
	if open == nil || open() != nil {
		writeError(writer, http.StatusServiceUnavailable, "native_action_unavailable", "Unable to open the log directory")
		return
	}
	writeData(writer, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *Host) handleOpenBrowser(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	var input struct {
		URL string `json:"url"`
	}
	if err := decodeRequestJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, "invalid_request", "A valid browser URL is required")
		return
	}
	rawURL := strings.TrimSpace(input.URL)
	parsed, err := url.Parse(rawURL)
	if err != nil || rawURL != input.URL || len(rawURL) > 4096 || parsed.Opaque != "" ||
		(parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" || parsed.User != nil {
		writeError(writer, http.StatusBadRequest, "invalid_url", "Only absolute HTTP and HTTPS URLs are allowed")
		return
	}
	h.nativeMu.RLock()
	open := h.openBrowserURL
	h.nativeMu.RUnlock()
	if open == nil || open(rawURL) != nil {
		writeError(writer, http.StatusServiceUnavailable, "native_action_unavailable", "Unable to open the browser")
		return
	}
	writeData(writer, http.StatusOK, map[string]string{"status": "ok"})
}

func (h *Host) checkServer(ctx context.Context, rawServerURL string) connectionCheck {
	normalized, err := appconfig.NormalizeServerURL(rawServerURL)
	if err != nil {
		return connectionCheck{
			Status: connectionIncompatible,
			Code:   "invalid_server_url",
		}
	}
	target, err := url.Parse(normalized)
	if err != nil {
		return connectionCheck{
			Status:    connectionIncompatible,
			ServerURL: normalized,
			Code:      "invalid_server_url",
		}
	}
	check := connectionCheck{Status: connectionOnline, ServerURL: normalized}

	var health struct {
		Status string `json:"status"`
	}
	status, err := h.getJSON(ctx, target, "/api/v1/healthz", &health)
	if status == http.StatusServiceUnavailable {
		check.Status = connectionNotReady
		check.Code = "server_not_ready"
		return check
	}
	if status >= http.StatusInternalServerError {
		check.Status = connectionOffline
		check.Code = "upstream_unavailable"
		return check
	}
	if err != nil {
		check.Status, check.Code = classifyConnectionError(err)
		return check
	}
	if health.Status == "degraded" {
		check.Status = connectionNotReady
		check.Code = "server_not_ready"
		return check
	}
	if status != http.StatusOK || health.Status != "ok" {
		check.Status = connectionIncompatible
		check.Code = "health_contract_mismatch"
		return check
	}

	var readiness struct {
		Status string `json:"status"`
	}
	status, err = h.getJSON(ctx, target, "/api/v1/readyz", &readiness)
	if status == http.StatusServiceUnavailable {
		check.Status = connectionNotReady
		check.Code = "server_not_ready"
		return check
	}
	if status >= http.StatusInternalServerError {
		check.Status = connectionOffline
		check.Code = "upstream_unavailable"
		return check
	}
	if err != nil {
		check.Status, check.Code = classifyConnectionError(err)
		return check
	}
	if status != http.StatusOK || readiness.Status != "ready" {
		check.Status = connectionIncompatible
		check.Code = "readiness_contract_mismatch"
		return check
	}

	var options struct {
		Data struct {
			Verification struct {
				SliderEnabled *bool `json:"sliderEnabled"`
			} `json:"verification"`
		} `json:"data"`
	}
	status, err = h.getJSON(ctx, target, "/api/v1/auth/login-options", &options)
	if status == http.StatusServiceUnavailable {
		check.Status = connectionNotReady
		check.Code = "server_not_ready"
		return check
	}
	if status >= http.StatusInternalServerError {
		check.Status = connectionOffline
		check.Code = "upstream_unavailable"
		return check
	}
	if err != nil {
		check.Status, check.Code = classifyConnectionError(err)
		return check
	}
	if status != http.StatusOK || options.Data.Verification.SliderEnabled == nil {
		check.Status = connectionIncompatible
		check.Code = "login_contract_mismatch"
		return check
	}

	return check
}

func (h *Host) getJSON(ctx context.Context, target *url.URL, path string, output any) (int, error) {
	requestURL := *target
	requestURL.Path = path
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, requestURL.String(), nil)
	if err != nil {
		return 0, err
	}
	request.Header.Set("Accept", "application/json")
	response, err := h.client.Do(request)
	if err != nil {
		return 0, err
	}
	defer cleanup.Close(response.Body)
	if response.StatusCode != http.StatusOK && response.StatusCode != http.StatusServiceUnavailable {
		return response.StatusCode, nil
	}

	limited := &io.LimitedReader{R: response.Body, N: connectionProbeMaxResponseSize + 1}
	decoder := json.NewDecoder(limited)
	if err := decoder.Decode(output); err != nil {
		return response.StatusCode, auth.ErrContractMismatch
	}
	if err := appconfig.EnsureJSONEOF(decoder); err != nil {
		return response.StatusCode, auth.ErrContractMismatch
	}
	if limited.N == 0 {
		return response.StatusCode, auth.ErrContractMismatch
	}
	return response.StatusCode, nil
}

func (h *Host) logoutOldServer(incoming *http.Request, target *url.URL) {
	if target == nil {
		return
	}
	requestURL := *target
	requestURL.Path = "/api/v1/auth/logout"
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, requestURL.String(), strings.NewReader("{}"))
	if err != nil {
		return
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "application/json")
	if authorization := incoming.Header.Get("Authorization"); authorization != "" {
		request.Header.Set("Authorization", authorization)
	}
	if cookie := incoming.Header.Get("Cookie"); cookie != "" {
		request.Header.Set("Cookie", cookie)
	}
	h.injectStoredRefreshCredential(request, target)
	response, err := h.client.Do(request)
	if err == nil {
		_ = response.Body.Close()
	}
}

func (h *Host) newReverseProxy() *httputil.ReverseProxy {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ResponseHeaderTimeout = 30 * time.Second
	transport.TLSHandshakeTimeout = 8 * time.Second
	return &httputil.ReverseProxy{
		Transport: transport,
		Rewrite: func(proxyRequest *httputil.ProxyRequest) {
			target, _ := proxyRequest.In.Context().Value(proxyTargetContextKey{}).(*url.URL)
			if target == nil {
				target = h.target.Load()
			}
			proxyRequest.SetURL(target)
			proxyRequest.Out.Host = target.Host
			for _, header := range []string{
				"Forwarded",
				"X-Forwarded-For",
				"X-Forwarded-Host",
				"X-Forwarded-Port",
				"X-Forwarded-Proto",
			} {
				proxyRequest.Out.Header.Del(header)
			}
			proxyRequest.SetXForwarded()
			proxyRequest.Out.Header.Set("X-Forwarded-Host", target.Host)
			proxyRequest.Out.Header.Set("X-Forwarded-Proto", target.Scheme)
			proxyRequest.Out.Header.Del("Origin")
			cleanPath := path.Clean(proxyRequest.Out.URL.Path)
			isAuthSessionRequest := proxyRequest.Out.Method == http.MethodPost &&
				(cleanPath == "/api/v1/auth/login" ||
					cleanPath == "/api/v1/auth/refresh" ||
					(strings.HasPrefix(cleanPath, "/api/v1/auth/desktop/attempts/") &&
						strings.HasSuffix(cleanPath, "/exchange")))
			if isAuthSessionRequest {
				proxyRequest.Out.Header.Set("Accept-Encoding", "identity")
			}
			if h.credentialsBlocked.Load() {
				if proxyRequest.Out.Method == http.MethodPost && cleanPath == "/api/v1/auth/logout" {
					h.blockSession(target, "", authRequestGeneration(proxyRequest.Out))
				}
				proxyRequest.Out.Header.Del("Authorization")
				proxyRequest.Out.Header.Del("Cookie")
				return
			}
			if proxyRequest.Out.Method == http.MethodPost &&
				(cleanPath == "/api/v1/auth/refresh" || cleanPath == "/api/v1/auth/logout") {
				h.injectStoredRefreshCredential(proxyRequest.Out, target)
			}
			if proxyRequest.Out.Method == http.MethodPost && cleanPath == "/api/v1/auth/logout" {
				h.blockSession(target, "", authRequestGeneration(proxyRequest.Out))
			}
		},
		ModifyResponse: h.modifyProxyResponse,
		ErrorHandler: func(writer http.ResponseWriter, request *http.Request, proxyErr error) {
			logging.Log.Error("Soha server is unavailable", "component", "http_proxy", "event", "app.proxy.upstream_unavailable", "request_id", request.Header.Get("X-Request-ID"), "error", proxyErr, "error_type", logging.ErrorType(proxyErr))
			writeError(writer, http.StatusBadGateway, "upstream_unavailable", "Soha server is unavailable")
		},
	}
}

func (h *Host) modifyProxyResponse(response *http.Response) error {
	request := response.Request
	if request == nil {
		return auth.ErrContractMismatch
	}
	requestTarget, _ := request.Context().Value(proxyTargetContextKey{}).(*url.URL)
	if requestTarget == nil || requestTarget != h.target.Load() {
		return auth.ErrContractMismatch
	}
	if err := rejectUpstreamRedirect(response); err != nil {
		return err
	}
	if event := proxyRejectionEvent(request, response.StatusCode); event != "" {
		logging.Log.Warn("upstream request rejected", "component", "http_proxy", "event", "app.proxy.rejected", "reason", event, "status", response.StatusCode, "request_id", request.Header.Get("X-Request-ID"))
	}
	cleanPath := path.Clean(request.URL.Path)
	isPasswordLogin := request.Method == http.MethodPost && cleanPath == "/api/v1/auth/login"
	isRefresh := request.Method == http.MethodPost && cleanPath == "/api/v1/auth/refresh"
	isLogout := request.Method == http.MethodPost && cleanPath == "/api/v1/auth/logout"
	isDesktopExchange := request.Method == http.MethodPost &&
		strings.HasPrefix(cleanPath, "/api/v1/auth/desktop/attempts/") &&
		strings.HasSuffix(cleanPath, "/exchange")
	if isRefresh && (response.StatusCode == http.StatusUnauthorized || response.StatusCode == http.StatusForbidden) {
		h.blockSession(requestTarget, auth.RequestRefreshToken(request), authRequestGeneration(request))
		clearAuthCookieHeaders(response.Header, auth.RequiresSecureCookies(requestTarget))
		return nil
	}
	if isLogout {
		clearAuthCookieHeaders(response.Header, auth.RequiresSecureCookies(requestTarget))
		return nil
	}
	if response.StatusCode < http.StatusOK || response.StatusCode >= http.StatusMultipleChoices {
		return nil
	}
	if isDesktopExchange {
		secure := auth.RequiresSecureCookies(requestTarget)
		exchange, err := auth.ReadDesktopExchange(response, secure, authRequestGeneration(request))
		if err != nil || !h.markAuthenticated(requestTarget, exchange.RefreshToken, exchange.Scope) {
			return auth.ErrContractMismatch
		}
		_ = response.Body.Close()
		response.Body = io.NopCloser(bytes.NewReader(exchange.Body))
		response.ContentLength = int64(len(exchange.Body))
		response.Header.Set("Content-Length", strconv.Itoa(len(exchange.Body)))
		response.Header.Set("Cache-Control", "no-store")
		setDesktopCookies(response.Header, exchange.Cookies, secure)
		return nil
	}
	if isPasswordLogin || isRefresh {
		refreshToken, err := auth.RefreshTokenFromSetCookies(
			response.Header.Values("Set-Cookie"),
			auth.RequiresSecureCookies(requestTarget),
		)
		if err != nil {
			return err
		}
		scope, err := auth.RedactRefreshTokenAndScope(response, authRequestGeneration(request))
		if err != nil {
			return err
		}
		if isRefresh {
			if !h.markRefreshed(requestTarget, auth.RequestRefreshToken(request), refreshToken, scope) {
				return auth.ErrContractMismatch
			}
		} else if !h.markAuthenticated(requestTarget, refreshToken, scope) {
			return auth.ErrContractMismatch
		}
	}
	return nil
}

func proxyRejectionEvent(request *http.Request, statusCode int) string {
	if request == nil || request.URL == nil ||
		(statusCode != http.StatusUnauthorized && statusCode != http.StatusForbidden) {
		return ""
	}
	if request.Method == http.MethodPost {
		cleanPath := path.Clean(request.URL.Path)
		switch cleanPath {
		case "/api/v1/auth/login":
			return "auth_login_rejected"
		case "/api/v1/auth/refresh":
			return "session_refresh_rejected"
		}
		if strings.HasPrefix(cleanPath, "/api/v1/auth/desktop/attempts/") &&
			strings.HasSuffix(cleanPath, "/exchange") {
			return "desktop_auth_exchange_rejected"
		}
	}
	return "api_authorization_rejected"
}

func (h *Host) markAuthenticated(requestTarget *url.URL, refreshToken string, scope auth.ResponseScope) bool {
	h.sessionMu.Lock()
	authenticated := h.markAuthenticatedLocked(requestTarget, refreshToken, scope)
	h.sessionMu.Unlock()
	if authenticated {
		h.publishNativeUIScope()
	}
	return authenticated
}

func (h *Host) markAuthenticatedLocked(requestTarget *url.URL, refreshToken string, scope auth.ResponseScope) bool {
	if requestTarget == nil || requestTarget != h.target.Load() || scope.Generation != h.nativeScope.Generation {
		return false
	}
	h.persistAuthenticatedLocked(requestTarget, refreshToken)
	h.advanceNativeUIScopeGenerationLocked()
	h.setAuthenticatedNativeUIScopeLocked(requestTarget, scope)
	return true
}

func (h *Host) persistAuthenticatedLocked(requestTarget *url.URL, refreshToken string) {
	h.replaceRefreshCredentialLocked(requestTarget, refreshToken)
	if h.config != nil {
		if err := h.config.Save(requestTarget.String(), false); err != nil {
			logging.Log.Error("session state persistence failed", "component", "session", "event", "app.session.persist_failed", "error", err, "error_type", logging.ErrorType(err))
		}
	}
	h.credentialsBlocked.Store(false)
}

func rejectUpstreamRedirect(response *http.Response) error {
	if response.StatusCode < http.StatusMultipleChoices || response.StatusCode >= http.StatusBadRequest {
		return nil
	}
	_ = response.Body.Close()
	payload := []byte(`{"error":{"code":"upstream_redirect_blocked","message":"External navigation is blocked in Soha Connect"}}`)
	response.StatusCode = http.StatusBadGateway
	response.Status = http.StatusText(http.StatusBadGateway)
	response.Body = io.NopCloser(strings.NewReader(string(payload)))
	response.ContentLength = int64(len(payload))
	response.Header.Del("Location")
	response.Header.Del("Set-Cookie")
	response.Header.Set("Content-Type", "application/json")
	response.Header.Set("Content-Length", fmt.Sprintf("%d", len(payload)))
	return nil
}

func classifyConnectionError(err error) (connectionStatus, string) {
	if errors.Is(err, auth.ErrContractMismatch) {
		return connectionIncompatible, "response_contract_mismatch"
	}
	var certificateInvalid x509.CertificateInvalidError
	var hostnameError x509.HostnameError
	var unknownAuthority x509.UnknownAuthorityError
	var rootsError x509.SystemRootsError
	var recordHeader tls.RecordHeaderError
	if errors.As(err, &certificateInvalid) || errors.As(err, &hostnameError) ||
		errors.As(err, &unknownAuthority) || errors.As(err, &rootsError) || errors.As(err, &recordHeader) {
		return connectionTLSError, "tls_validation_failed"
	}
	return connectionOffline, "server_unreachable"
}

func validateHostMutation(writer http.ResponseWriter, request *http.Request) bool {
	if request.Method != http.MethodPost {
		writeMethodNotAllowed(writer, http.MethodPost)
		return false
	}
	if !isTrustedAppRequest(request) {
		writeError(writer, http.StatusForbidden, "untrusted_origin", "Request origin is not allowed")
		return false
	}
	mediaType, _, err := mime.ParseMediaType(request.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/json" {
		writeError(writer, http.StatusUnsupportedMediaType, "invalid_content_type", "Content-Type must be application/json")
		return false
	}
	return true
}

func isTrustedAppOrigin(rawOrigin string) bool {
	if rawOrigin == "wails://localhost" || rawOrigin == "http://wails.localhost" {
		return true
	}
	devServer, err := url.Parse(os.Getenv("FRONTEND_DEVSERVER_URL"))
	if err != nil || devServer.Port() == "" {
		return false
	}
	port := devServer.Port()
	devOrigin := devServer.Scheme + "://" + devServer.Host
	return rawOrigin == devOrigin || rawOrigin == "wails://localhost:"+port || rawOrigin == "http://wails.localhost:"+port
}

func isTrustedAppRequest(request *http.Request) bool {
	origin := request.Header.Get("Origin")
	if isTrustedAppOrigin(origin) {
		return true
	}
	if origin != "" {
		return false
	}
	if request.Method == http.MethodGet || request.Method == http.MethodHead {
		return true
	}

	// Wails' native asset transport overwrites this header before invoking the embedded handler.
	windowID, err := strconv.ParseUint(request.Header.Get("X-Wails-Window-Id"), 10, 32)
	return err == nil && windowID > 0
}

func decodeRequestJSON(request *http.Request, output any) error {
	decoder := json.NewDecoder(io.LimitReader(request.Body, 4097))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(output); err != nil {
		return err
	}
	return appconfig.EnsureJSONEOF(decoder)
}

func clearAuthCookieHeaders(header http.Header, secure bool) {
	expires := time.Unix(1, 0).UTC()
	for _, cookie := range []http.Cookie{
		{
			Name:     "soha_refresh_token",
			Path:     "/api/v1/auth",
			Secure:   secure,
			HttpOnly: true,
			SameSite: http.SameSiteLaxMode,
			MaxAge:   -1,
			Expires:  expires,
		},
		{
			Name:     "soha_refresh_token",
			Path:     "/",
			Secure:   secure,
			HttpOnly: true,
			SameSite: http.SameSiteLaxMode,
			MaxAge:   -1,
			Expires:  expires,
		},
		{
			Name:     auth.ProtocolAccessCookieName,
			Path:     "/",
			Secure:   secure,
			HttpOnly: true,
			SameSite: http.SameSiteLaxMode,
			MaxAge:   -1,
			Expires:  expires,
		},
	} {
		header.Add("Set-Cookie", cookie.String())
	}
}

func clearAuthCookies(writer http.ResponseWriter, secure bool) {
	clearAuthCookieHeaders(writer.Header(), secure)
}

func setStaticSecurityHeaders(header http.Header) {
	scriptSource := "script-src 'self'"
	connectSource := "connect-src 'self'"
	if os.Getenv("FRONTEND_DEVSERVER_URL") != "" {
		scriptSource += " 'unsafe-inline' 'unsafe-eval'"
		connectSource += " ws: wss:"
	}
	header.Set("Content-Security-Policy", strings.Join([]string{
		"default-src 'self'",
		scriptSource,
		"style-src 'self' 'unsafe-inline'",
		"img-src 'self' data: https: http://127.0.0.1:* http://[::1]:*",
		"font-src 'self' data:",
		connectSource,
		"frame-src 'none'",
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'self'",
	}, "; "))
	header.Set("Referrer-Policy", "no-referrer")
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("X-Frame-Options", "DENY")
}

func writeMethodNotAllowed(writer http.ResponseWriter, allowed string) {
	writer.Header().Set("Allow", allowed)
	writeError(writer, http.StatusMethodNotAllowed, "method_not_allowed", "Method is not allowed")
}

func writeError(writer http.ResponseWriter, status int, code string, message string) {
	writeJSON(writer, status, map[string]any{
		"error": map[string]string{
			"code":    code,
			"message": message,
		},
	})
}

func writeData(writer http.ResponseWriter, status int, data any) {
	writeJSON(writer, status, map[string]any{"data": data})
}

func writeJSON(writer http.ResponseWriter, status int, payload any) {
	writer.Header().Set("Content-Type", "application/json")
	writer.Header().Set("Cache-Control", "no-store")
	writer.WriteHeader(status)
	_ = json.NewEncoder(writer).Encode(payload)
}
