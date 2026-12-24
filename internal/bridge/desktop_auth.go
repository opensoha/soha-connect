package bridge

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/opensoha/soha-connect/internal/auth"
)

type pendingDeviceGrant struct {
	grantID        string
	deviceCode     string
	codeVerifier   string
	claimRequestID string
	target         *url.URL
	generation     uint64
	expiresAt      time.Time
}

func newUUIDv4() (string, error) {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	raw[6] = (raw[6] & 0x0f) | 0x40
	raw[8] = (raw[8] & 0x3f) | 0x80
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x", raw[0:4], raw[4:6], raw[6:8], raw[8:10], raw[10:16]), nil
}

type desktopAuthStartRequest struct {
	ProviderID string `json:"providerId"`
}

func (h *Host) handleDesktopAuth(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	var input desktopAuthStartRequest
	if err := decodeRequestJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, "invalid_request", "A desktop login provider is required")
		return
	}
	providerID := strings.TrimSpace(input.ProviderID)
	if providerID == "" {
		providerID = "soha"
	}
	if providerID != input.ProviderID && input.ProviderID != "" || len(providerID) > 128 {
		writeError(writer, http.StatusBadRequest, "invalid_request", "A desktop login provider is required")
		return
	}
	if !h.desktopAuthMu.TryLock() {
		writeError(writer, http.StatusConflict, "desktop_auth_in_progress", "Another desktop login is already in progress")
		return
	}
	defer h.desktopAuthMu.Unlock()
	h.sessionMu.Lock()
	target, generation := h.target.Load(), h.nativeScope.Generation
	h.sessionMu.Unlock()
	if h.hasPendingSwitch() {
		writeError(writer, http.StatusServiceUnavailable, "server_switch_pending", "Server switch is pending")
		return
	}

	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		writeError(writer, http.StatusServiceUnavailable, "desktop_auth_listener_unavailable", "Unable to start the desktop login callback")
		return
	}
	callbackPathToken, err := auth.RandomToken(24)
	if err != nil {
		_ = listener.Close()
		writeError(writer, http.StatusServiceUnavailable, "desktop_auth_unavailable", "Unable to prepare desktop login")
		return
	}
	codeVerifier, err := auth.RandomToken(32)
	if err != nil {
		_ = listener.Close()
		writeError(writer, http.StatusServiceUnavailable, "desktop_auth_unavailable", "Unable to prepare desktop login")
		return
	}
	callbackPath := "/callback/" + callbackPathToken
	redirectURI := fmt.Sprintf("http://127.0.0.1:%d%s", listener.Addr().(*net.TCPAddr).Port, callbackPath)
	attempt, actionErr := auth.CreateAttemptWithMeta(
		request.Context(),
		h.client,
		target,
		providerID,
		redirectURI,
		codeVerifier,
		auth.DesktopClientMeta{
			ClientID:      "soha-connect",
			DeviceName:    h.appInfo.Hostname,
			ClientVersion: h.appInfo.Version,
		},
	)
	if actionErr != nil {
		_ = listener.Close()
		writeDesktopAuthError(writer, actionErr)
		return
	}
	authorizationURL, err := auth.ValidateAuthorizationURL(target, attempt.AttemptID, attempt.AuthorizationURL)
	if err != nil {
		_ = listener.Close()
		writeError(writer, http.StatusBadGateway, "desktop_auth_contract_mismatch", "Soha Server returned an invalid desktop login URL")
		return
	}

	callbacks := make(chan auth.Callback, 1)
	serveErrors := make(chan struct{}, 1)
	callbackServer := &http.Server{
		Handler:           auth.NewCallbackHandler(callbackPath, attempt.AttemptID, callbacks),
		ReadHeaderTimeout: 3 * time.Second,
		IdleTimeout:       3 * time.Second,
	}
	go func() {
		if err := callbackServer.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serveErrors <- struct{}{}
		}
	}()
	defer func() {
		shutdownContext, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		_ = callbackServer.Shutdown(shutdownContext)
	}()

	h.nativeMu.RLock()
	openBrowser := h.openBrowserURL
	h.nativeMu.RUnlock()
	if openBrowser == nil || openBrowser(authorizationURL) != nil {
		writeError(writer, http.StatusServiceUnavailable, "desktop_auth_browser_unavailable", "Unable to open the system browser")
		return
	}

	wait := time.Until(attempt.ExpiresAt)
	if wait <= 0 || wait > h.desktopAuthTimeout {
		wait = h.desktopAuthTimeout
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()

	select {
	case callback := <-callbacks:
		if target != h.target.Load() {
			writeError(writer, http.StatusConflict, "desktop_auth_server_changed", "Soha Server changed during desktop login")
			return
		}
		if callback.Error != "" {
			writeError(writer, http.StatusForbidden, "desktop_auth_denied", "Desktop login was denied")
			return
		}
		exchange, actionErr := auth.ExchangeCode(request.Context(), h.client, target, callback, codeVerifier, generation)
		if actionErr != nil {
			writeDesktopAuthError(writer, actionErr)
			return
		}
		if !h.markAuthenticated(target, exchange.RefreshToken, exchange.Scope) {
			writeError(writer, http.StatusConflict, "desktop_auth_server_changed", "Soha Server changed during desktop login")
			return
		}
		setDesktopCookies(writer.Header(), exchange.Cookies, auth.RequiresSecureCookies(target))
		if exchange.RequestID != "" {
			writer.Header().Set("X-Request-ID", exchange.RequestID)
		}
		writer.Header().Set("Content-Type", "application/json")
		writer.Header().Set("Cache-Control", "no-store")
		writer.WriteHeader(http.StatusOK)
		_, _ = writer.Write(exchange.Body)
	case <-timer.C:
		writeError(writer, http.StatusRequestTimeout, "desktop_auth_timeout", "Desktop login timed out")
	case <-request.Context().Done():
		writeError(writer, http.StatusRequestTimeout, "desktop_auth_cancelled", "Desktop login was cancelled")
	case <-serveErrors:
		writeError(writer, http.StatusServiceUnavailable, "desktop_auth_listener_unavailable", "Desktop login callback stopped unexpectedly")
	}
}

func writeDesktopAuthError(writer http.ResponseWriter, err *auth.DesktopError) {
	writeError(writer, err.Status, err.Code, err.Message)
}

func setDesktopCookies(header http.Header, cookies []string, secure bool) {
	header.Del("Set-Cookie")
	if len(cookies) == 0 {
		// A previous browser cookie would otherwise take precedence over the new keyring entry.
		clearAuthCookieHeaders(header, secure)
		return
	}
	for _, cookie := range cookies {
		header.Add("Set-Cookie", cookie)
	}
}

type deviceAuthGrantRequest struct {
	GrantID string `json:"grantId"`
}

func (h *Host) handleDeviceAuthStart(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	h.sessionMu.Lock()
	target, generation := h.target.Load(), h.nativeScope.Generation
	h.sessionMu.Unlock()
	if h.hasPendingSwitch() {
		writeError(writer, http.StatusServiceUnavailable, "server_switch_pending", "Server switch is pending")
		return
	}
	codeVerifier, err := auth.RandomToken(32)
	if err != nil {
		writeError(writer, http.StatusServiceUnavailable, "device_auth_unavailable", "Unable to prepare device login")
		return
	}
	claimRequestID, err := newUUIDv4()
	if err != nil {
		writeError(writer, http.StatusServiceUnavailable, "device_auth_unavailable", "Unable to prepare device login")
		return
	}
	deviceName := strings.TrimSpace(h.appInfo.Hostname)
	if deviceName == "" {
		deviceName = "Soha Connect"
	}
	clientVersion := strings.TrimSpace(h.appInfo.Version)
	if clientVersion == "" {
		clientVersion = "unknown"
	}
	attempt, actionErr := auth.CreateDeviceAuthorization(
		request.Context(),
		h.client,
		target,
		deviceName,
		clientVersion,
		codeVerifier,
	)
	if actionErr != nil {
		writeDesktopAuthError(writer, actionErr)
		return
	}
	expiresAt := time.Now().Add(auth.DefaultTimeout)
	if !attempt.ExpiresAt.IsZero() && attempt.ExpiresAt.After(time.Now()) {
		expiresAt = attempt.ExpiresAt
	} else if attempt.ExpiresIn > 0 {
		expiresAt = time.Now().Add(time.Duration(attempt.ExpiresIn) * time.Second)
	}
	h.deviceAuthMu.Lock()
	h.pendingDeviceGrant = &pendingDeviceGrant{
		grantID:        attempt.GrantID,
		deviceCode:     attempt.DeviceCode,
		codeVerifier:   codeVerifier,
		claimRequestID: claimRequestID,
		target:         target,
		generation:     generation,
		expiresAt:      expiresAt,
	}
	h.deviceAuthMu.Unlock()

	h.nativeMu.RLock()
	openBrowser := h.openBrowserURL
	h.nativeMu.RUnlock()
	if openBrowser != nil {
		_ = openBrowser(attempt.VerificationURI)
	}
	writeJSON(writer, http.StatusOK, map[string]any{
		"data": map[string]any{
			"grantId":         attempt.GrantID,
			"userCode":        attempt.UserCode,
			"verificationUri": attempt.VerificationURI,
			"expiresIn":       attempt.ExpiresIn,
			"expiresAt":       attempt.ExpiresAt,
			"interval":        attempt.Interval,
		},
	})
}

func (h *Host) handleDeviceAuthPoll(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	var input deviceAuthGrantRequest
	if err := decodeRequestJSON(request, &input); err != nil || strings.TrimSpace(input.GrantID) == "" {
		writeError(writer, http.StatusBadRequest, "invalid_request", "A device grantId is required")
		return
	}
	h.deviceAuthMu.Lock()
	grant := h.pendingDeviceGrant
	if grant == nil || grant.grantID != input.GrantID || (!grant.expiresAt.IsZero() && time.Now().After(grant.expiresAt)) {
		if grant != nil && !grant.expiresAt.IsZero() && time.Now().After(grant.expiresAt) {
			h.pendingDeviceGrant = nil
		}
		h.deviceAuthMu.Unlock()
		writeError(writer, http.StatusNotFound, "device_grant_not_found", "Unknown or expired device login request")
		return
	}
	if grant.target != h.target.Load() {
		h.pendingDeviceGrant = nil
		h.deviceAuthMu.Unlock()
		writeError(writer, http.StatusConflict, "desktop_auth_server_changed", "Soha Server changed during device login")
		return
	}
	h.deviceAuthMu.Unlock()
	result, actionErr := auth.PollDeviceToken(
		request.Context(),
		h.client,
		grant.target,
		grant.deviceCode,
		grant.codeVerifier,
		grant.claimRequestID,
		grant.generation,
	)
	if actionErr != nil {
		writeDesktopAuthError(writer, actionErr)
		return
	}
	switch result.Status {
	case "pending":
		writeJSON(writer, http.StatusOK, map[string]any{
			"data": map[string]any{
				"status":     "pending",
				"retryAfter": result.RetryAfter,
			},
		})
	case "error":
		h.deviceAuthMu.Lock()
		if h.pendingDeviceGrant != nil && h.pendingDeviceGrant.grantID == input.GrantID {
			h.pendingDeviceGrant = nil
		}
		h.deviceAuthMu.Unlock()
		writeJSON(writer, http.StatusOK, map[string]any{
			"data": map[string]any{
				"status":  "error",
				"code":    result.ErrorCode,
				"message": result.ErrorMessage,
			},
		})
	case "authenticated":
		h.deviceAuthMu.Lock()
		if h.pendingDeviceGrant != nil && h.pendingDeviceGrant.grantID == input.GrantID {
			h.pendingDeviceGrant = nil
		}
		h.deviceAuthMu.Unlock()
		exchange := result.Exchange
		if !h.markAuthenticated(grant.target, exchange.RefreshToken, exchange.Scope) {
			writeError(writer, http.StatusConflict, "desktop_auth_server_changed", "Soha Server changed during device login")
			return
		}
		setDesktopCookies(writer.Header(), exchange.Cookies, auth.RequiresSecureCookies(grant.target))
		if exchange.RequestID != "" {
			writer.Header().Set("X-Request-ID", exchange.RequestID)
		}
		var sessionEnvelope struct {
			Data json.RawMessage `json:"data"`
		}
		if json.Unmarshal(exchange.Body, &sessionEnvelope) != nil || len(sessionEnvelope.Data) == 0 {
			writeError(writer, http.StatusBadGateway, "device_auth_contract_mismatch", "Invalid Soha Server device login response")
			return
		}
		writeJSON(writer, http.StatusOK, map[string]any{
			"data": map[string]any{
				"status":  "authenticated",
				"session": sessionEnvelope.Data,
			},
		})
	}
}

func (h *Host) clearPendingDeviceGrant() {
	h.deviceAuthMu.Lock()
	h.pendingDeviceGrant = nil
	h.deviceAuthMu.Unlock()
}

func (h *Host) handleDeviceAuthCancel(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	var input deviceAuthGrantRequest
	if err := decodeRequestJSON(request, &input); err != nil || strings.TrimSpace(input.GrantID) == "" {
		writeError(writer, http.StatusBadRequest, "invalid_request", "A device grantId is required")
		return
	}
	h.deviceAuthMu.Lock()
	var grant *pendingDeviceGrant
	if h.pendingDeviceGrant != nil && h.pendingDeviceGrant.grantID == input.GrantID {
		grant = h.pendingDeviceGrant
		h.pendingDeviceGrant = nil
	}
	h.deviceAuthMu.Unlock()
	if grant != nil {
		auth.CancelDeviceAuthorization(request.Context(), h.client, grant.target, grant.deviceCode, grant.codeVerifier)
	}
	writeJSON(writer, http.StatusOK, map[string]any{
		"data": map[string]any{"ok": true},
	})
}
