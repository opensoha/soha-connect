package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

const (
	notificationDedupWindow = 10 * time.Minute
	notificationCooldown    = 15 * time.Second
	notificationOpenAction  = "soha_open"
)

type notificationRequest struct {
	ID         string `json:"id"`
	Category   string `json:"category"`
	Title      string `json:"title"`
	Body       string `json:"body"`
	TargetPath string `json:"targetPath"`
}

type notificationCapability struct {
	Supported                bool   `json:"supported"`
	Platform                 string `json:"platform"`
	Permission               string `json:"permission"`
	ClickNavigationSupported bool   `json:"clickNavigationSupported"`
	Reason                   string `json:"reason"`
}

type notificationSendResult struct {
	Status string `json:"status"`
	Reason string `json:"reason,omitempty"`
}

func sanitizeAppNavigateTarget(raw string) (string, bool) {
	if len(raw) > 512 || strings.ContainsAny(raw, "#<>\"`") ||
		strings.IndexFunc(raw, unicode.IsSpace) >= 0 {
		return "", false
	}
	decoded, err := url.PathUnescape(raw)
	if err != nil || !utf8.ValidString(decoded) || strings.Contains(decoded, "//") ||
		strings.Contains(decoded, `\`) || strings.IndexFunc(decoded, unicode.IsControl) >= 0 {
		return "", false
	}
	path, _, _ := strings.Cut(raw, "?")
	root, _, _ := strings.Cut(strings.TrimPrefix(path, "/"), "/")
	if !strings.HasPrefix(path, "/") || (root != "inbox" && root != "assistant" && root != "space") {
		return "", false
	}
	path, _ = url.PathUnescape(path)
	// Prevent a later router decode from changing the path again.
	if strings.Contains(path, "%") {
		return "", false
	}
	for segment := range strings.SplitSeq(path, "/") {
		if segment == ".." {
			return "", false
		}
	}
	return raw, true
}

func (input *notificationRequest) validate() bool {
	input.ID = strings.TrimSpace(input.ID)
	input.Title = cleanNotificationText(input.Title)
	input.Body = cleanNotificationText(input.Body)
	switch input.Category {
	case "approval", "mesh_inquiry", "delegation":
	default:
		return false
	}
	if input.ID == "" || strings.IndexFunc(input.ID, unicode.IsControl) >= 0 ||
		input.Title == "" || utf8.RuneCountInString(input.Title) > 120 || utf8.RuneCountInString(input.Body) > 400 {
		return false
	}
	var valid bool
	input.TargetPath, valid = sanitizeAppNavigateTarget(input.TargetPath)
	return valid
}

func cleanNotificationText(value string) string {
	return strings.TrimSpace(strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return -1
		}
		return r
	}, value))
}

type notificationBackend interface {
	application.ServiceStartup
	application.ServiceShutdown
	CheckNotificationAuthorization() (bool, error)
	RequestNotificationAuthorization() (bool, error)
	OnNotificationResponse(func(notifications.NotificationResult))
	RegisterNotificationCategory(notifications.NotificationCategory) error
	SendNotification(notifications.NotificationOptions) error
	SendNotificationWithActions(notifications.NotificationOptions) error
}

type notificationController struct {
	platform  string
	backend   notificationBackend
	preflight func(context.Context) string
	respond   func(notifications.NotificationResult)
	now       func() time.Time

	mu                  sync.Mutex
	cap                 notificationCapability
	linuxOpenAction     bool
	permissionRequested bool
	ids                 map[string]time.Time
	categories          map[string]time.Time
}

func newNotificationController(platform string, backend notificationBackend, now func() time.Time) *notificationController {
	return &notificationController{
		platform:   platform,
		backend:    backend,
		now:        now,
		cap:        unavailableNotificationCapability(platform, "unavailable"),
		ids:        make(map[string]time.Time),
		categories: make(map[string]time.Time),
	}
}

func newNativeNotificationController(host *appHost) *notificationController {
	c := newNotificationController(runtime.GOOS, notifications.New(), time.Now)
	if runtime.GOOS == "darwin" {
		c.preflight = checkNotificationBundle
	}
	c.respond = func(result notifications.NotificationResult) {
		host.handleNotificationResponse(c.platform, result)
	}
	return c
}

func checkNotificationBundle(ctx context.Context) string {
	executable, err := os.Executable()
	if err != nil {
		return "macos_bundle_required"
	}
	macOS := filepath.Dir(executable)
	contents := filepath.Dir(macOS)
	bundle := filepath.Dir(contents)
	if filepath.Base(macOS) != "MacOS" || filepath.Base(contents) != "Contents" || filepath.Ext(bundle) != ".app" {
		return "macos_bundle_required"
	}
	// UNUserNotificationCenter requires an application identity before it can be initialized.
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if err := exec.CommandContext(ctx, "/usr/bin/codesign", "--verify", "--strict", bundle).Run(); err != nil {
		return "macos_signed_bundle_required"
	}
	return ""
}

func unavailableNotificationCapability(platform, reason string) notificationCapability {
	return notificationCapability{Platform: platform, Permission: "unknown", Reason: reason}
}

func (c *notificationController) markUnavailable(reason string) {
	c.mu.Lock()
	c.cap = unavailableNotificationCapability(c.platform, reason)
	c.mu.Unlock()
}

func (c *notificationController) ServiceStartup(ctx context.Context, options application.ServiceOptions) error {
	// Wails treats any service startup error as fatal to App.Run.
	defer func() {
		if recover() != nil {
			c.markUnavailable("startup_failed")
			appLog.Warn("native notification service panicked during startup", "platform", c.platform)
		}
	}()
	if c.platform != "darwin" && c.platform != "windows" && c.platform != "linux" {
		c.markUnavailable("unsupported_platform")
		return nil
	}
	if c.preflight != nil {
		if reason := c.preflight(ctx); reason != "" {
			c.markUnavailable(reason)
			return nil
		}
	}
	if err := c.backend.ServiceStartup(ctx, options); err != nil {
		c.markUnavailable("startup_failed")
		appLog.Warn("native notifications unavailable", "platform", c.platform, "error_type", logErrorType(err))
		return nil
	}
	c.backend.OnNotificationResponse(c.respond)
	linuxOpenAction := c.platform == "linux" && c.backend.RegisterNotificationCategory(notifications.NotificationCategory{
		ID:      notificationOpenAction,
		Actions: []notifications.NotificationAction{{ID: notificationOpenAction, Title: "Open Soha"}},
	}) == nil
	permission := "granted"
	if c.platform == "darwin" {
		permission = "unknown"
	}
	c.mu.Lock()
	c.cap = notificationCapability{
		Supported:                true,
		Platform:                 c.platform,
		Permission:               permission,
		ClickNavigationSupported: c.platform != "linux",
	}
	c.linuxOpenAction = linuxOpenAction
	c.mu.Unlock()
	return nil
}

func (c *notificationController) ServiceShutdown() error {
	c.mu.Lock()
	started := c.cap.Supported
	c.cap = unavailableNotificationCapability(c.platform, "unavailable")
	c.mu.Unlock()
	if !started {
		return nil
	}
	c.backend.OnNotificationResponse(nil)
	return c.backend.ServiceShutdown()
}

func (c *notificationController) capability() notificationCapability {
	if c == nil {
		return unavailableNotificationCapability(runtime.GOOS, "unavailable")
	}
	c.mu.Lock()
	capability := c.cap
	c.mu.Unlock()
	if capability.Supported && c.platform == "darwin" {
		capability.Permission = c.permission(false)
	}
	return capability
}

func (c *notificationController) permission(request bool) string {
	allowed, err := c.backend.CheckNotificationAuthorization()
	if err != nil {
		return "unknown"
	}
	if allowed {
		return "granted"
	}
	if request {
		c.mu.Lock()
		prompt := !c.permissionRequested
		c.permissionRequested = true
		c.mu.Unlock()
		if prompt {
			allowed, err = c.backend.RequestNotificationAuthorization()
			if err != nil {
				return "unknown"
			}
			if allowed {
				return "granted"
			}
		}
	}
	// The beta.16 permission check returns false for both denied and not determined.
	return "not_granted"
}

func (c *notificationController) send(input notificationRequest, scope nativeUIScope) notificationSendResult {
	if c == nil {
		return notificationSendResult{Status: "unsupported", Reason: "unavailable"}
	}
	c.mu.Lock()
	if !c.cap.Supported {
		reason := c.cap.Reason
		c.mu.Unlock()
		return notificationSendResult{Status: "unsupported", Reason: reason}
	}
	now := c.now()
	for id, expires := range c.ids {
		if !expires.IsZero() && !now.Before(expires) {
			delete(c.ids, id)
		}
	}
	if _, found := c.ids[input.ID]; found {
		c.mu.Unlock()
		return notificationSendResult{Status: "deduped"}
	}
	if expires, found := c.categories[input.Category]; found && (expires.IsZero() || now.Before(expires)) {
		c.mu.Unlock()
		return notificationSendResult{Status: "throttled"}
	}
	// Zero timestamps reserve an in-flight send until the native call completes.
	c.ids[input.ID] = time.Time{}
	c.categories[input.Category] = time.Time{}
	linuxOpenAction := c.linuxOpenAction
	c.mu.Unlock()

	reason := c.deliver(input, scope, linuxOpenAction)
	c.mu.Lock()
	defer c.mu.Unlock()
	if reason != "" {
		delete(c.ids, input.ID)
		delete(c.categories, input.Category)
		return notificationSendResult{Status: "unsupported", Reason: reason}
	}
	sentAt := c.now()
	c.ids[input.ID] = sentAt.Add(notificationDedupWindow)
	c.categories[input.Category] = sentAt.Add(notificationCooldown)
	return notificationSendResult{Status: "sent"}
}

func (c *notificationController) deliver(input notificationRequest, scope nativeUIScope, linuxOpenAction bool) string {
	if c.platform == "darwin" && c.permission(true) != "granted" {
		return "permission_not_granted"
	}
	options := notifications.NotificationOptions{
		ID:    uuid.NewString(),
		Title: input.Title,
		Body:  input.Body,
		Data:  map[string]any{"targetPath": input.TargetPath, "scope": notificationScopeTag(scope)},
	}
	var err error
	if linuxOpenAction {
		options.CategoryID = notificationOpenAction
		err = c.backend.SendNotificationWithActions(options)
	} else {
		err = c.backend.SendNotification(options)
	}
	if err != nil {
		appLog.Warn("native notification delivery failed", "platform", c.platform, "error_type", logErrorType(err))
		return "send_failed"
	}
	return ""
}

func notificationScopeTag(scope nativeUIScope) string {
	if !scope.Authenticated {
		return ""
	}
	// Bind notification navigation to the signed-in account and app run without publishing credentials.
	identity := scope.SessionID
	if identity == "" {
		identity = strconv.FormatUint(scope.Generation, 10)
	}
	payload, _ := json.Marshal([4]string{scope.Epoch, scope.ServerURL, scope.UserID, identity})
	digest := sha256.Sum256(payload)
	return hex.EncodeToString(digest[:])
}

func notificationResponseTarget(platform string, result notifications.NotificationResult) (string, bool) {
	if result.Error != nil {
		return "", false
	}
	switch result.Response.ActionIdentifier {
	case notifications.DefaultActionIdentifier:
		// beta.16 reports a user's Linux dismissal as DEFAULT_ACTION too.
		if platform != "darwin" && platform != "windows" {
			return "", false
		}
	case notificationOpenAction:
	default:
		return "", false
	}
	target, _ := result.Response.UserInfo["targetPath"].(string)
	return sanitizeAppNavigateTarget(target)
}

func (h *appHost) handleNotificationResponse(platform string, result notifications.NotificationResult) {
	target, ok := notificationResponseTarget(platform, result)
	tag, _ := result.Response.UserInfo["scope"].(string)
	if ok && h.focusMain != nil && tag != "" && tag == notificationScopeTag(h.nativeUIScopeSnapshot()) {
		h.focusMain(target, tag)
	}
}

func appNavigateTargetScript(targetPath string) string {
	encoded, _ := json.Marshal(targetPath)
	return `window.dispatchEvent(new CustomEvent('soha-navigate-target', {detail: {path: ` + string(encoded) + `}}))`
}

func (h *appHost) handleNotificationCapability(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeMethodNotAllowed(w, http.MethodGet)
		return
	}
	if !isTrustedAppRequest(r) {
		writeError(w, http.StatusForbidden, "untrusted_origin", "Request origin is not allowed")
		return
	}
	writeData(w, http.StatusOK, h.notifications.capability())
}

func (h *appHost) handleNotificationSend(w http.ResponseWriter, r *http.Request) {
	if !validateHostMutation(w, r) {
		return
	}
	scope := h.nativeUIScopeSnapshot()
	if !scope.Authenticated {
		writeError(w, http.StatusUnauthorized, "unauthorized", "Sign in before sending a notification")
		return
	}
	var input *notificationRequest
	if err := decodeRequestJSON(r, &input); err != nil || input == nil || !input.validate() {
		writeError(w, http.StatusBadRequest, "invalid_request", "Notification fields or target path are invalid")
		return
	}
	writeData(w, http.StatusOK, h.notifications.send(*input, scope))
}

func (h *appHost) handleFocusMain(w http.ResponseWriter, r *http.Request) {
	if !validateHostMutation(w, r) {
		return
	}
	scope := h.nativeUIScopeSnapshot()
	if !scope.Authenticated {
		writeError(w, http.StatusUnauthorized, "unauthorized", "Sign in before opening the main window")
		return
	}
	var input *struct {
		TargetPath json.RawMessage `json:"targetPath"`
	}
	if err := decodeRequestJSON(r, &input); err != nil || input == nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "Request body must be a JSON object")
		return
	}
	targetPath := ""
	if input.TargetPath != nil {
		var path *string
		if err := json.Unmarshal(input.TargetPath, &path); err != nil || path == nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "Target path must be a string")
			return
		}
		if *path != "" {
			var valid bool
			targetPath, valid = sanitizeAppNavigateTarget(*path)
			if !valid {
				writeError(w, http.StatusBadRequest, "invalid_request", "Target path is invalid")
				return
			}
		}
	}
	if h.focusMain == nil {
		writeError(w, http.StatusServiceUnavailable, "main_window_unavailable", "Main window is unavailable")
		return
	}
	h.focusMain(targetPath, notificationScopeTag(scope))
	writeData(w, http.StatusOK, map[string]string{"status": "focused"})
}
