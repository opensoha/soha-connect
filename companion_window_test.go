package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
)

func TestWindowPositionStoreRoundTrip(t *testing.T) {
	store := &windowPositionStore{path: filepath.Join(t.TempDir(), "nested", "position.json")}
	want := windowPosition{X: 144, Y: -20}
	if err := store.save(want); err != nil {
		t.Fatalf("save position: %v", err)
	}
	got, ok := store.load()
	if !ok || got != want {
		t.Fatalf("load position = %#v, %v; want %#v, true", got, ok, want)
	}
	info, err := os.Stat(store.path)
	if err != nil {
		t.Fatalf("stat position: %v", err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("position mode = %o; want 600", info.Mode().Perm())
	}
}

func TestWindowPositionStoreRejectsInvalidState(t *testing.T) {
	path := filepath.Join(t.TempDir(), "position.json")
	if err := os.WriteFile(path, []byte(`{"x":100001,"y":0}`), 0o600); err != nil {
		t.Fatalf("write invalid state: %v", err)
	}
	store := &windowPositionStore{path: path}
	if _, ok := store.load(); ok {
		t.Fatal("invalid position was accepted")
	}
}

func TestTrayNormalizeState(t *testing.T) {
	longLabel := strings.Repeat("界", 64)
	tests := []struct {
		name string
		in   trayStateInput
		want trayStateInput
	}{
		{"defaults", trayStateInput{}, trayStateInput{Locale: "zh_CN", ConnectionStatus: "checking"}},
		{
			"keep supported values and trim controls",
			trayStateInput{"en_US", "online", " \u3000Office\r\n\t-\x00\x1f东 \n", 3},
			trayStateInput{"en_US", "online", "Office-东", 3},
		},
		{
			"cap by rune count and clamp high",
			trayStateInput{"zh_CN", "offline", "\t" + longLabel + "🙂", 1002},
			trayStateInput{"zh_CN", "offline", longLabel, 999},
		},
		{
			"fall back and clamp low",
			trayStateInput{"en-US", "unknown", "\r\n\t\x00", -1},
			trayStateInput{Locale: "zh_CN", ConnectionStatus: "checking"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := normalizeTrayState(tt.in); got != tt.want {
				t.Errorf("normalizeTrayState(%+v) = %+v, want %+v", tt.in, got, tt.want)
			}
		})
	}
}

func TestTrayFormatLabels(t *testing.T) {
	tests := []struct {
		name, status, server string
		pending              int
		zh, en, tooltip      string
	}{
		{"connected", "online", "", 0, "已连接", "Connected", "Soha"},
		{"connected with server", "online", "Office", 0, "已连接 · Office", "Connected · Office", "Soha"},
		{"connected with pending", "online", "Office", 3, "已连接 · 3 条待处理", "Connected · 3 pending", "Soha (3)"},
		{"pending capped", "online", "", 1000, "已连接 · 999 条待处理", "Connected · 999 pending", "Soha (999)"},
		{"offline with pending", "offline", "Office", 2, "连接断开", "Offline", "Soha (2)"},
		{"checking", "checking", "", 0, "正在连接...", "Connecting...", "Soha"},
		{"unconfigured", "unconfigured", "", 0, "未配置服务器", "Server not configured", "Soha"},
		{"not ready", "not_ready", "", 0, "服务未就绪", "Service not ready", "Soha"},
		{"TLS error", "tls_error", "Office", 1, "证书校验失败", "TLS error", "Soha (1)"},
		{"incompatible", "incompatible", "", 0, "服务端版本不兼容", "Incompatible server", "Soha"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			in := trayStateInput{"zh_CN", tt.status, tt.server, tt.pending}
			want := trayLabels{tt.zh, tt.tooltip, "打开 Soha", "显示伴随窗", "隐藏伴随窗", "退出"}
			if got := formatTrayLabels(normalizeTrayState(in)); got != want {
				t.Errorf("Chinese labels = %+v, want %+v", got, want)
			}
			in.Locale = "en_US"
			want = trayLabels{tt.en, tt.tooltip, "Show Soha", "Show Companion", "Hide Companion", "Quit"}
			if got := formatTrayLabels(normalizeTrayState(in)); got != want {
				t.Errorf("English labels = %+v, want %+v", got, want)
			}
		})
	}
}

func TestTrayControllerConcurrentUpdate(t *testing.T) {
	var queueMu sync.Mutex
	var jobs []func()
	var refreshed []trayLabels
	initial := formatTrayLabels(normalizeTrayState(trayStateInput{}))
	controller := &trayController{
		labels:  initial,
		applied: initial,
		dispatch: func(job func()) {
			queueMu.Lock()
			jobs = append(jobs, job)
			queueMu.Unlock()
		},
		refresh: func(_, next trayLabels) {
			refreshed = append(refreshed, next)
		},
	}
	var workers sync.WaitGroup
	for i := range 32 {
		workers.Go(func() {
			controller.Update(trayStateInput{ConnectionStatus: "online", PendingCount: i + 1})
		})
	}
	workers.Wait()
	latest := trayStateInput{Locale: "en_US", ConnectionStatus: "online", PendingCount: 42}
	controller.Update(latest)
	if len(jobs) != 1 {
		t.Fatalf("queued updates = %d, want 1", len(jobs))
	}
	jobs[0]()
	if len(refreshed) != 1 || refreshed[0].Status != "Connected · 42 pending" || refreshed[0].Tooltip != "Soha (42)" {
		t.Fatalf("refreshed labels = %+v, want only the latest English labels", refreshed)
	}
	jobs = nil
	for range 32 {
		workers.Go(func() { controller.Update(latest) })
	}
	workers.Wait()
	if len(jobs) != 0 {
		t.Fatalf("duplicate state queued %d updates", len(jobs))
	}
	controller.Update(trayStateInput{ConnectionStatus: "offline"})
	controller.Update(latest)
	if len(jobs) != 1 {
		t.Fatalf("queued updates after reverting = %d, want 1", len(jobs))
	}
	jobs[0]()
	if len(refreshed) != 1 {
		t.Errorf("reverting to the visible state refreshed the menu: %+v", refreshed)
	}
}

func TestHostTrayAndCompanionRoutes(t *testing.T) {
	trayInput := trayStateInput{"en_US", "online", "Office", 7}
	routes := []struct {
		name, path, body, status string
	}{
		{"tray-state", "/app/v1/host/tray-state", `{"locale":"en_US","connectionStatus":"online","serverLabel":"Office","pendingCount":7}`, "updated"},
		{"companion show", "/app/v1/host/companion/show", `{}`, "shown"},
		{"companion hide", "/app/v1/host/companion/hide", `{}`, "hidden"},
	}
	for _, route := range routes {
		t.Run(route.name, func(t *testing.T) {
			unwiredCode, unwiredError := http.StatusServiceUnavailable, "companion_window_unavailable"
			if route.status == "updated" {
				unwiredCode, unwiredError = http.StatusOK, ""
			}
			tests := []struct {
				name, method, body, contentType, errorCode string
				code                                       int
				untrusted, unwired                         bool
			}{
				{"trusted JSON", http.MethodPost, route.body, "application/json", "", http.StatusOK, false, false},
				{"untrusted origin", http.MethodPost, route.body, "application/json", "untrusted_origin", http.StatusForbidden, true, false},
				{"wrong method", http.MethodGet, route.body, "application/json", "method_not_allowed", http.StatusMethodNotAllowed, false, false},
				{"wrong content type", http.MethodPost, route.body, "text/plain", "invalid_content_type", http.StatusUnsupportedMediaType, false, false},
				{"unknown field", http.MethodPost, `{"extra":true}`, "application/json", "invalid_request", http.StatusBadRequest, false, false},
				{"null body", http.MethodPost, `null`, "application/json", "invalid_request", http.StatusBadRequest, false, false},
				{"trailing JSON", http.MethodPost, route.body + `{}`, "application/json", "invalid_request", http.StatusBadRequest, false, false},
				{"unwired callback", http.MethodPost, route.body, "application/json", unwiredError, unwiredCode, false, true},
			}
			for _, tt := range tests {
				t.Run(tt.name, func(t *testing.T) {
					host := &appHost{}
					var calls []string
					if !tt.unwired {
						host.setTrayAndCompanionActions(func(in trayStateInput) {
							if in != trayInput {
								t.Errorf("tray callback input = %+v, want %+v", in, trayInput)
							}
							calls = append(calls, "updated")
						}, func() { calls = append(calls, "shown") }, func() { calls = append(calls, "hidden") })
					}
					request := newJSONRequest(tt.method, route.path, tt.body)
					request.Header.Set("Content-Type", tt.contentType)
					if tt.untrusted {
						request.Header.Set("Origin", "https://untrusted.example")
						request.Header.Set("X-Wails-Window-Id", "1")
					}
					response := httptest.NewRecorder()
					host.ServeHTTP(response, request)
					if response.Code != tt.code {
						t.Fatalf("HTTP status = %d, want %d: %s", response.Code, tt.code, response.Body)
					}
					var payload struct {
						Data  map[string]string `json:"data"`
						Error map[string]string `json:"error"`
					}
					if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
						t.Fatalf("decode response: %v", err)
					}
					if tt.errorCode != "" {
						if payload.Error["code"] != tt.errorCode {
							t.Errorf("error code = %q, want %q", payload.Error["code"], tt.errorCode)
						}
					} else if payload.Data["status"] != route.status {
						t.Errorf("response status = %q, want %q", payload.Data["status"], route.status)
					}
					if tt.code == http.StatusOK && !tt.unwired {
						if len(calls) != 1 || calls[0] != route.status {
							t.Errorf("callbacks = %v, want [%s]", calls, route.status)
						}
					} else if len(calls) != 0 {
						t.Errorf("unexpected callbacks: %v", calls)
					}
				})
			}
		})
	}
}
