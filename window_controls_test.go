package main

import (
	"encoding/json"
	"maps"
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"testing"
)

func TestWindowControlCustomPlatform(t *testing.T) {
	for platform, want := range map[string]bool{"darwin": false, "windows": true, "linux": true, "other": false} {
		t.Run(platform, func(t *testing.T) {
			if got := customWindowControlsForPlatform(platform); got != want {
				t.Errorf("customWindowControlsForPlatform(%q) = %t, want %t", platform, got, want)
			}
		})
	}
}

func TestWindowControlState(t *testing.T) {
	const path = "/app/v1/host/window/state"
	host := &appHost{}
	want := map[string]any{
		"maximized":      false,
		"customControls": runtime.GOOS == "windows" || runtime.GOOS == "linux",
		"platform":       runtime.GOOS,
	}
	checkWindowControlResponse(t, host, httptest.NewRequest(http.MethodGet, path, nil), http.StatusOK, want, "")

	host.windowControls.isMaximized = func() bool { return true }
	want["maximized"] = true
	checkWindowControlResponse(t, host, newJSONRequest(http.MethodGet, path, ""), http.StatusOK, want, "")

	untrusted := newJSONRequest(http.MethodGet, path, "")
	untrusted.Header.Set("Origin", "https://untrusted.example")
	checkWindowControlResponse(t, host, untrusted, http.StatusForbidden, nil, "untrusted_origin")
	response := checkWindowControlResponse(t, host, newJSONRequest(http.MethodPost, path, `{}`), http.StatusMethodNotAllowed, nil, "method_not_allowed")
	if allow := response.Header().Get("Allow"); allow != http.MethodGet {
		t.Errorf("Allow = %q, want GET", allow)
	}
}

func TestWindowControlActions(t *testing.T) {
	for _, test := range []struct {
		name      string
		action    string
		maximized bool
		data      map[string]any
	}{
		{"minimize", "minimize", false, map[string]any{"status": "minimized"}},
		{"maximize", "toggle-maximize", false, map[string]any{"status": "ok", "maximized": true}},
		{"restore", "toggle-maximize", true, map[string]any{"status": "ok", "maximized": false}},
		{"close", "close", false, map[string]any{"status": "closed"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			var calls []string
			host := &appHost{windowControls: mainWindowControls{
				minimize: func() { calls = append(calls, "minimize") },
				close:    func() { calls = append(calls, "close") },
				toggleMaximize: func() bool {
					calls = append(calls, "toggle-maximize")
					return !test.maximized
				},
			}}
			// Match a same-origin request from the native renderer before login.
			request := newJSONRequest(http.MethodPost, "/app/v1/host/window/"+test.action, "")
			request.Header.Del("Origin")
			request.Header.Set("X-Wails-Window-Id", "1")
			request.Header.Set(wailsRequestBodyHeader, "%7B%7D")
			checkWindowControlResponse(t, host, request, http.StatusOK, test.data, "")
			if len(calls) != 1 || calls[0] != test.action {
				t.Errorf("action calls = %v, want [%s]", calls, test.action)
			}
		})
	}
}

func TestWindowControlActionErrors(t *testing.T) {
	for _, path := range []string{"/app/v1/host/window/minimize", "/app/v1/host/window/toggle-maximize", "/app/v1/host/window/close"} {
		t.Run(path, func(t *testing.T) {
			host := &appHost{}
			checkWindowControlResponse(t, host, newJSONRequest(http.MethodPost, path, `{}`), http.StatusServiceUnavailable, nil, "main_window_unavailable")

			calls := 0
			unexpectedAction := func() { calls++ }
			host.windowControls = mainWindowControls{
				minimize: unexpectedAction,
				close:    unexpectedAction,
				toggleMaximize: func() bool {
					unexpectedAction()
					return false
				},
			}
			untrusted := newJSONRequest(http.MethodPost, path, `{}`)
			untrusted.Header.Set("Origin", "https://untrusted.example")
			untrusted.Header.Set("X-Wails-Window-Id", "1")
			checkWindowControlResponse(t, host, untrusted, http.StatusForbidden, nil, "untrusted_origin")
			response := checkWindowControlResponse(t, host, newJSONRequest(http.MethodGet, path, `{}`), http.StatusMethodNotAllowed, nil, "method_not_allowed")
			if allow := response.Header().Get("Allow"); allow != http.MethodPost {
				t.Errorf("Allow = %q, want POST", allow)
			}
			for _, test := range []struct{ name, body string }{
				{"empty body", ""}, {"null", "null"}, {"malformed", "{"}, {"array", "[]"},
				{"unknown field", `{"unexpected":true}`}, {"multiple values", `{} {}`},
				{"trailing value past limit", `{}` + strings.Repeat(" ", 4096) + `{}`},
			} {
				t.Run(test.name, func(t *testing.T) {
					checkWindowControlResponse(t, host, newJSONRequest(http.MethodPost, path, test.body), http.StatusBadRequest, nil, "invalid_request")
				})
			}
			if calls != 0 {
				t.Errorf("invalid requests called window actions %d times", calls)
			}
		})
	}
}

func TestWindowControlEventScript(t *testing.T) {
	for _, test := range []struct {
		literal   string
		maximized bool
	}{{"false", false}, {"true", true}} {
		t.Run(test.literal, func(t *testing.T) {
			want := `window.dispatchEvent(new CustomEvent('soha-window-state', {detail: {maximized: ` + test.literal + `}}))`
			if got := windowStateEventScript(test.maximized); got != want {
				t.Errorf("event script = %q, want %q", got, want)
			}
		})
	}
}

func checkWindowControlResponse(t *testing.T, host *appHost, request *http.Request, wantStatus int, wantData map[string]any, wantCode string) *httptest.ResponseRecorder {
	t.Helper()
	response := httptest.NewRecorder()
	host.ServeHTTP(response, request)
	var payload struct {
		Data  map[string]any
		Error struct{ Code string }
	}
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode response %q: %v", response.Body.String(), err)
	}
	if response.Code != wantStatus || payload.Error.Code != wantCode || !maps.Equal(payload.Data, wantData) {
		t.Fatalf("response = %d %s, want %d data=%v error=%q", response.Code, response.Body.String(), wantStatus, wantData, wantCode)
	}
	return response
}
