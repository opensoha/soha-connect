package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
)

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
			trayStateInput{"en_US", "online", " \u3000Office\r\n\t-\x00\x1f东 \n"},
			trayStateInput{"en_US", "online", "Office-东"},
		},
		{
			"cap by rune count",
			trayStateInput{"zh_CN", "offline", "\t" + longLabel + "🙂"},
			trayStateInput{"zh_CN", "offline", longLabel},
		},
		{
			"fall back on invalid settings",
			trayStateInput{"en-US", "unknown", "\r\n\t\x00"},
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

func TestHostTrayState(t *testing.T) {
	const body = `{"locale":"en_US","connectionStatus":"online","serverLabel":"Office"}`
	for _, test := range []struct {
		name, method, body, contentType, errorCode string
		code                                       int
		untrusted, unwired                         bool
	}{
		{"trusted JSON", http.MethodPost, body, "application/json", "", http.StatusOK, false, false},
		{"untrusted origin", http.MethodPost, body, "application/json", "untrusted_origin", http.StatusForbidden, true, false},
		{"wrong method", http.MethodGet, body, "application/json", "method_not_allowed", http.StatusMethodNotAllowed, false, false},
		{"wrong content type", http.MethodPost, body, "text/plain", "invalid_content_type", http.StatusUnsupportedMediaType, false, false},
		{"unknown field", http.MethodPost, `{"extra":true}`, "application/json", "invalid_request", http.StatusBadRequest, false, false},
		{"removed pending count", http.MethodPost, `{"locale":"en_US","connectionStatus":"online","serverLabel":"Office","pendingCount":7}`, "application/json", "invalid_request", http.StatusBadRequest, false, false},
		{"null body", http.MethodPost, `null`, "application/json", "invalid_request", http.StatusBadRequest, false, false},
		{"trailing JSON", http.MethodPost, body + `{}`, "application/json", "invalid_request", http.StatusBadRequest, false, false},
		{"unwired callback", http.MethodPost, body, "application/json", "", http.StatusOK, false, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			host := &appHost{}
			calls := 0
			if !test.unwired {
				host.setTrayStateUpdate(func(in trayStateInput) {
					want := trayStateInput{"en_US", "online", "Office"}
					if in != want {
						t.Errorf("tray callback input = %+v, want %+v", in, want)
					}
					calls++
				})
			}
			request := newJSONRequest(test.method, hostPrefix+"/host/tray-state", test.body)
			request.Header.Set("Content-Type", test.contentType)
			if test.untrusted {
				request.Header.Set("Origin", "https://untrusted.example")
				request.Header.Set("X-Wails-Window-Id", "1")
			}
			response := httptest.NewRecorder()
			host.ServeHTTP(response, request)
			if response.Code != test.code {
				t.Fatalf("HTTP status = %d, want %d: %s", response.Code, test.code, response.Body)
			}
			var payload struct {
				Data  struct{ Status string } `json:"data"`
				Error struct{ Code string }   `json:"error"`
			}
			if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil || payload.Error.Code != test.errorCode {
				t.Fatalf("response = %s, want error %q: %v", response.Body, test.errorCode, err)
			}
			wantCalls := 0
			if test.code == http.StatusOK {
				if payload.Data.Status != "updated" {
					t.Errorf("response status = %q, want updated", payload.Data.Status)
				}
				if !test.unwired {
					wantCalls = 1
				}
			}
			if calls != wantCalls {
				t.Errorf("callbacks = %d, want %d", calls, wantCalls)
			}
		})
	}
}

func TestTrayFormatLabels(t *testing.T) {
	tests := []struct {
		name, status, server string
		zh, en               string
	}{
		{"connected", "online", "", "已连接", "Connected"},
		{"connected with server", "online", "Office", "已连接 · Office", "Connected · Office"},
		{"offline", "offline", "Office", "连接断开", "Offline"},
		{"checking", "checking", "", "正在连接...", "Connecting..."},
		{"unconfigured", "unconfigured", "", "未配置服务器", "Server not configured"},
		{"not ready", "not_ready", "", "服务未就绪", "Service not ready"},
		{"TLS error", "tls_error", "Office", "证书校验失败", "TLS error"},
		{"incompatible", "incompatible", "", "服务端版本不兼容", "Incompatible server"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			in := trayStateInput{"zh_CN", tt.status, tt.server}
			want := trayLabels{tt.zh, "打开 Soha Connect", "退出"}
			if got := formatTrayLabels(normalizeTrayState(in)); got != want {
				t.Errorf("Chinese labels = %+v, want %+v", got, want)
			}
			in.Locale = "en_US"
			want = trayLabels{tt.en, "Show Soha Connect", "Quit"}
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
			controller.Update(trayStateInput{ConnectionStatus: "online", ServerLabel: strconv.Itoa(i + 1)})
		})
	}
	workers.Wait()
	latest := trayStateInput{Locale: "en_US", ConnectionStatus: "online", ServerLabel: "Office"}
	controller.Update(latest)
	if len(jobs) != 1 {
		t.Fatalf("queued updates = %d, want 1", len(jobs))
	}
	jobs[0]()
	if len(refreshed) != 1 || refreshed[0] != (trayLabels{"Connected · Office", "Show Soha Connect", "Quit"}) {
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
