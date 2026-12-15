package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

func TestSanitizeAppNavigateTarget(t *testing.T) {
	valid := []string{
		"/inbox?id=123", "/assistant?mesh=inbox", "/space?locateUserId=用户%2042", "/inbox/nested/",
		"/inbox?q=normal..query", "/space?q=%22label%22+%26+100%25", "/inbox/" + strings.Repeat("a", 505),
	}
	for _, target := range valid {
		if path, ok := sanitizeAppNavigateTarget(target); !ok || path != target {
			t.Errorf("valid target %q = %q, %t", target, path, ok)
		}
	}
	invalid := []string{
		"", "inbox", "/inboxish", "/spaces", "https://example.com/inbox", "//example.com/inbox", "javascript:alert(1)",
		"/inbox//a", "/inbox/%2fa", "/inbox/..", "/inbox/a/../b", "/inbox/%2e%2E/space", "/inbox/%252e%252e/space",
		"/inbox/a%2F..%2fother", `/inbox\evil`, "/inbox/?q=%5c", "/inbox/\n", "/space?q=%00", "/space?q=%C2%85",
		"/inbox?x=<script>", "/inbox?x=%ZZ", "/inbox?x=%ff", "/inbox#other", "/inbox/" + strings.Repeat("a", 506),
	}
	for _, target := range invalid {
		if path, ok := sanitizeAppNavigateTarget(target); ok || path != "" {
			t.Errorf("invalid target %q = %q, %t", target, path, ok)
		}
	}
}

type testNotificationBackend struct {
	start    func() error
	response func(notifications.NotificationResult)
	deliver  func(notifications.NotificationOptions) error
	check    bool
	prompt   func() bool
	stops    int
}

func (b *testNotificationBackend) ServiceStartup(context.Context, application.ServiceOptions) error {
	if b.start != nil {
		return b.start()
	}
	return nil
}

func (b *testNotificationBackend) ServiceShutdown() error { b.stops++; return nil }
func (b *testNotificationBackend) CheckNotificationAuthorization() (bool, error) {
	return b.check, nil
}
func (b *testNotificationBackend) RequestNotificationAuthorization() (bool, error) {
	return b.prompt != nil && b.prompt(), nil
}
func (b *testNotificationBackend) OnNotificationResponse(cb func(notifications.NotificationResult)) {
	b.response = cb
}
func (*testNotificationBackend) RegisterNotificationCategory(notifications.NotificationCategory) error {
	return nil
}
func (b *testNotificationBackend) SendNotification(options notifications.NotificationOptions) error {
	return b.deliver(options)
}
func (b *testNotificationBackend) SendNotificationWithActions(options notifications.NotificationOptions) error {
	return b.deliver(options)
}

func startTestNotificationController(t *testing.T, controller *notificationController) {
	t.Helper()
	if err := controller.ServiceStartup(t.Context(), application.ServiceOptions{}); err != nil {
		t.Fatalf("notification startup must not fail App.Run: %v", err)
	}
	t.Cleanup(func() {
		if err := controller.ServiceShutdown(); err != nil {
			t.Error(err)
		}
	})
}

func TestNotificationStartupDegrades(t *testing.T) {
	for _, test := range []struct {
		name, reason string
		start        func() error
		preflight    func(context.Context) string
	}{
		{"native startup error", "startup_failed", func() error { return errors.New("session bus unavailable") }, nil},
		{"native startup panic", "startup_failed", func() error { panic("notification startup") }, nil},
		{"unsigned macOS bundle", "macos_signed_bundle_required", nil, func(context.Context) string { return "macos_signed_bundle_required" }},
	} {
		t.Run(test.name, func(t *testing.T) {
			backend := &testNotificationBackend{start: test.start}
			controller := newNotificationController("darwin", backend, time.Now)
			controller.preflight = test.preflight
			startTestNotificationController(t, controller)
			if cap := controller.capability(); cap.Supported || cap.ClickNavigationSupported || cap.Reason != test.reason {
				t.Errorf("capability = %+v", cap)
			}
			if got := controller.send(notificationRequest{}, nativeUIScope{}); got.Status != "unsupported" || got.Reason != test.reason {
				t.Errorf("send result = %+v", got)
			}
		})
	}
}

func TestNotificationMacPermission(t *testing.T) {
	prompts, sends := 0, 0
	backend := &testNotificationBackend{
		prompt:  func() bool { prompts++; return false },
		deliver: func(notifications.NotificationOptions) error { sends++; return nil },
	}
	c := newNotificationController("darwin", backend, time.Now)
	startTestNotificationController(t, c)
	if cap := c.capability(); !cap.Supported || cap.Permission != "not_granted" || prompts != 0 {
		t.Fatalf("capability = %+v, prompts = %d", cap, prompts)
	}
	input := notificationRequest{ID: "1", Category: "approval"}
	for range 2 {
		if got := c.send(input, nativeUIScope{}); got.Status != "unsupported" || got.Reason != "permission_not_granted" {
			t.Errorf("denied send = %+v", got)
		}
	}
	backend.check = true
	if got := c.send(input, nativeUIScope{}); got.Status != "sent" || sends != 1 || prompts != 1 {
		t.Errorf("authorized send = %+v, sends = %d, prompts = %d", got, sends, prompts)
	}
}

func TestNotificationDedupCooldown(t *testing.T) {
	timeNow := time.Time{}
	sends := 0
	backend := &testNotificationBackend{deliver: func(notifications.NotificationOptions) error { sends++; return nil }}
	c := newNotificationController("windows", backend, func() time.Time { return timeNow })
	startTestNotificationController(t, c)
	try := func(id, category, want string) {
		t.Helper()
		if got := c.send(notificationRequest{ID: id, Category: category}, nativeUIScope{}); got.Status != want {
			t.Errorf("send %s/%s = %+v, want %s", id, category, got, want)
		}
	}
	try("1", "approval", "sent")
	try("1", "delegation", "deduped")
	try("2", "approval", "throttled")
	try("3", "mesh_inquiry", "sent")
	timeNow = timeNow.Add(notificationCooldown)
	try("2", "approval", "sent")
	timeNow = timeNow.Add(notificationDedupWindow - notificationCooldown - time.Nanosecond)
	try("1", "approval", "deduped")
	timeNow = timeNow.Add(time.Nanosecond)
	try("1", "approval", "sent")
	if sends != 4 {
		t.Errorf("native sends = %d, want 4", sends)
	}
}

func TestNotificationConcurrentReservations(t *testing.T) {
	entered, release := make(chan struct{}), make(chan struct{})
	var firstSend sync.Once
	backend := &testNotificationBackend{deliver: func(notifications.NotificationOptions) error {
		firstSend.Do(func() { close(entered); <-release })
		return errors.New("delivery failed")
	}}
	c := newNotificationController("linux", backend, time.Now)
	startTestNotificationController(t, c)
	send := func(id string) notificationSendResult {
		return c.send(notificationRequest{ID: id, Category: "approval"}, nativeUIScope{})
	}
	result := make(chan notificationSendResult, 1)
	go func() { result <- send("first") }()
	<-entered
	var wg sync.WaitGroup
	for range 20 {
		wg.Go(func() {
			if got := send("first"); got.Status != "deduped" {
				t.Errorf("same ID = %+v", got)
			}
			if got := send("second"); got.Status != "throttled" {
				t.Errorf("same category = %+v", got)
			}
			if !c.capability().Supported {
				t.Error("capability became unsupported during delivery")
			}
		})
	}
	wg.Wait()
	close(release)
	if got := <-result; got.Status != "unsupported" || got.Reason != "send_failed" {
		t.Errorf("delivery failure = %+v", got)
	}
	if got := send("first"); got.Reason != "send_failed" {
		t.Errorf("failed delivery reservation blocks retry: %+v", got)
	}
}

func TestNotificationResponseTarget(t *testing.T) {
	for _, test := range []struct {
		platform, action, target string
		resultError              error
		want                     bool
	}{
		{"linux", notifications.DefaultActionIdentifier, "/inbox", nil, false},
		{"linux", notificationOpenAction, "/inbox", nil, true},
		{"darwin", notifications.DefaultActionIdentifier, "/inbox", nil, true},
		{"windows", notifications.DefaultActionIdentifier, "/inbox", nil, true},
		{"darwin", "com.apple.UNNotificationDismissActionIdentifier", "/inbox", nil, false},
		{"windows", "", "/inbox", nil, false},
		{"linux", "other_action", "/inbox", nil, false},
		{"linux", notificationOpenAction, "/space/../other", nil, false},
		{"windows", notifications.DefaultActionIdentifier, "/inbox", errors.New("invalid response"), false},
	} {
		result := notifications.NotificationResult{
			Error: test.resultError,
			Response: notifications.NotificationResponse{
				ActionIdentifier: test.action,
				UserInfo:         map[string]any{"targetPath": test.target},
			},
		}
		if path, ok := notificationResponseTarget(test.platform, result); ok != test.want || (ok && path != test.target) {
			t.Errorf("response %s/%s/%s = %q, %t", test.platform, test.action, test.target, path, ok)
		}
	}
}

func TestNotificationClickUsesCurrentSession(t *testing.T) {
	host := &appHost{nativeScope: nativeUIScope{Authenticated: true, Epoch: "app-run", UserID: "user", SessionID: "session"}}
	var opened []string
	host.focusMain = func(target, _ string) { opened = append(opened, target) }
	var options notifications.NotificationOptions
	backend := &testNotificationBackend{deliver: func(input notifications.NotificationOptions) error { options = input; return nil }}
	c := newNotificationController("linux", backend, time.Now)
	c.respond = func(result notifications.NotificationResult) { host.handleNotificationResponse("linux", result) }
	startTestNotificationController(t, c)
	input := notificationRequest{ID: "1", Category: "approval", TargetPath: "/inbox?id=42"}
	if got := c.send(input, host.nativeUIScopeSnapshot()); got.Status != "sent" {
		t.Fatalf("send = %+v", got)
	}
	result := notifications.NotificationResult{Response: notifications.NotificationResponse{
		ActionIdentifier: notifications.DefaultActionIdentifier,
		UserInfo:         options.Data,
	}}
	backend.response(result)
	result.Response.ActionIdentifier = notificationOpenAction
	backend.response(result)
	host.nativeScope.SessionID = "next-session"
	backend.response(result)
	if len(opened) != 1 || opened[0] != input.TargetPath {
		t.Errorf("opened targets = %q", opened)
	}
}

func TestNotificationNavigationScriptUsesJSON(t *testing.T) {
	const path = "/inbox?label=\"});attack();//<script>\u2028"
	script := appNavigateTargetScript(path)
	encoded := strings.TrimPrefix(script, "window.dispatchEvent(new CustomEvent('soha-navigate-target', {detail: {path: ")
	encoded = strings.TrimSuffix(encoded, "}}))")
	var decoded string
	if err := json.Unmarshal([]byte(encoded), &decoded); err != nil || decoded != path || strings.Contains(script, "<script>") {
		t.Errorf("unsafe navigation script = %s, decode error = %v", script, err)
	}
}

func hostNotificationRequest(t *testing.T, h *appHost, path, method, origin, contentType, body string, wantCode int, wantError string, data any) {
	t.Helper()
	request := newJSONRequest(method, hostPrefix+path, body)
	request.Header.Set("Origin", origin)
	request.Header.Set("Content-Type", contentType)
	recorder := httptest.NewRecorder()
	h.ServeHTTP(recorder, request)
	if recorder.Code != wantCode {
		t.Fatalf("HTTP status = %d, want %d: %s", recorder.Code, wantCode, recorder.Body)
	}
	var response struct {
		Data  json.RawMessage       `json:"data"`
		Error struct{ Code string } `json:"error"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Error.Code != wantError {
		t.Fatalf("response = %s, want error %q: %v", recorder.Body, wantError, err)
	}
	if data != nil {
		if err := json.Unmarshal(response.Data, data); err != nil {
			t.Fatalf("decode response data: %v", err)
		}
	}
}

func TestHostNotificationCapability(t *testing.T) {
	const path = "/host/notifications/capability"
	host := &appHost{}
	var cap notificationCapability
	hostNotificationRequest(t, host, path, "GET", "https://untrusted.example", "", "", 403, "untrusted_origin", nil)
	hostNotificationRequest(t, host, path, "POST", "wails://localhost", "", "", 405, "method_not_allowed", nil)
	hostNotificationRequest(t, host, path, "GET", "wails://localhost", "", "", 200, "", &cap)
	if cap.Supported || cap.Platform != runtime.GOOS || cap.Reason != "unavailable" {
		t.Errorf("unwired capability = %+v", cap)
	}
	host.notifications = newNotificationController("linux", &testNotificationBackend{}, time.Now)
	startTestNotificationController(t, host.notifications)
	cap = notificationCapability{}
	hostNotificationRequest(t, host, path, "GET", "", "", "", 200, "", &cap)
	if !cap.Supported || cap.Platform != "linux" || cap.ClickNavigationSupported || cap.Permission != "granted" || cap.Reason != "" {
		t.Errorf("Linux capability = %+v", cap)
	}
}

func TestHostNotificationSend(t *testing.T) {
	const path = "/host/notifications/send"
	const valid = `{"id":"approval-1","category":"approval","title":"A\u0000B","body":"C\u007fD","targetPath":"/inbox?id=1"}`
	host := &appHost{}
	hostNotificationRequest(t, host, path, "POST", "wails://localhost", "application/json", valid, 401, "unauthorized", nil)
	host.nativeScope = nativeUIScope{Authenticated: true, Epoch: "app-run", UserID: "user"}
	hostNotificationRequest(t, host, path, "POST", "https://untrusted.example", "application/json", valid, 403, "untrusted_origin", nil)
	hostNotificationRequest(t, host, path, "POST", "wails://localhost", "text/plain", valid, 415, "invalid_content_type", nil)
	hostNotificationRequest(t, host, path, "GET", "wails://localhost", "application/json", valid, 405, "method_not_allowed", nil)
	for _, invalid := range []string{
		"null", "[]", `{}`, valid + `{}`, strings.Replace(valid, `"body"`, `"unknown"`, 1),
		strings.Replace(valid, "approval-1", " ", 1), strings.Replace(valid, `"approval"`, `"other"`, 1),
		strings.Replace(valid, `/inbox?id=1`, `/inbox/%2e%2e`, 1), strings.Replace(valid, `/inbox?id=1`, ``, 1),
		strings.Replace(valid, `A\u0000B`, `\u0000`, 1), strings.Replace(valid, `A\u0000B`, strings.Repeat("界", 121), 1),
		strings.Replace(valid, `C\u007fD`, strings.Repeat("界", 401), 1),
	} {
		hostNotificationRequest(t, host, path, "POST", "wails://localhost", "application/json", invalid, 400, "invalid_request", nil)
	}
	var result notificationSendResult
	hostNotificationRequest(t, host, path, "POST", "wails://localhost", "application/json", valid, 200, "", &result)
	if result.Status != "unsupported" || result.Reason != "unavailable" {
		t.Errorf("unwired result = %+v", result)
	}
	var delivered []notifications.NotificationOptions
	backend := &testNotificationBackend{deliver: func(options notifications.NotificationOptions) error {
		delivered = append(delivered, options)
		return nil
	}}
	host.notifications = newNotificationController("linux", backend, time.Now)
	startTestNotificationController(t, host.notifications)
	for _, test := range []struct{ body, status string }{
		{valid, "sent"}, {valid, "deduped"}, {strings.Replace(valid, "approval-1", "approval-2", 1), "throttled"},
	} {
		result = notificationSendResult{}
		hostNotificationRequest(t, host, path, "POST", "wails://localhost", "application/json", test.body, 200, "", &result)
		if result.Status != test.status || result.Reason != "" {
			t.Errorf("send result = %+v, want %s", result, test.status)
		}
	}
	if len(delivered) != 1 || delivered[0].Title != "AB" || delivered[0].Body != "CD" ||
		delivered[0].Data["targetPath"] != "/inbox?id=1" || delivered[0].CategoryID != notificationOpenAction {
		t.Errorf("native deliveries = %+v", delivered)
	}
}

func TestHostFocusMain(t *testing.T) {
	const path = "/host/focus-main"
	const valid = `{"targetPath":"/space?locateUserId=42"}`
	host := &appHost{}
	hostNotificationRequest(t, host, path, "POST", "wails://localhost", "application/json", valid, 401, "unauthorized", nil)
	host.nativeScope = nativeUIScope{Authenticated: true, Epoch: "app-run", UserID: "user"}
	hostNotificationRequest(t, host, path, "POST", "wails://localhost", "application/json", valid, 503, "main_window_unavailable", nil)
	var targets []string
	host.focusMain = func(target, tag string) {
		if tag == "" || tag != notificationScopeTag(host.nativeScope) {
			t.Errorf("focus must be tied to authenticated scope")
		}
		targets = append(targets, target)
	}
	hostNotificationRequest(t, host, path, "POST", "https://untrusted.example", "application/json", valid, 403, "untrusted_origin", nil)
	hostNotificationRequest(t, host, path, "POST", "wails://localhost", "text/plain", valid, 415, "invalid_content_type", nil)
	hostNotificationRequest(t, host, path, "GET", "wails://localhost", "application/json", valid, 405, "method_not_allowed", nil)
	for _, invalid := range []string{"null", "[]", `{"targetPath":null}`, `{"targetPath":42}`, `{"targetPath":"//untrusted.example"}`, `{"targetPath":"/inbox/../other"}`, `{"extra":"/inbox"}`, valid + `{}`} {
		hostNotificationRequest(t, host, path, "POST", "wails://localhost", "application/json", invalid, 400, "invalid_request", nil)
	}
	for _, body := range []string{valid, `{}`, `{"targetPath":""}`} {
		var result notificationSendResult
		hostNotificationRequest(t, host, path, "POST", "wails://localhost", "application/json", body, 200, "", &result)
		if result.Status != "focused" {
			t.Errorf("focus result = %+v", result)
		}
	}
	if len(targets) != 3 || targets[0] != "/space?locateUserId=42" || targets[1] != "" || targets[2] != "" {
		t.Errorf("focus targets = %q", targets)
	}
}
