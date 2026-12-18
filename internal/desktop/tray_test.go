package desktop

import (
	"strconv"
	"strings"
	"sync"
	"testing"
)

func TestTrayNormalizeState(t *testing.T) {
	longLabel := strings.Repeat("界", 64)
	tests := []struct {
		name string
		in   TrayState
		want TrayState
	}{
		{"defaults", TrayState{}, TrayState{Locale: "zh_CN", ConnectionStatus: "checking"}},
		{
			"keep supported values and trim controls",
			TrayState{"en_US", "online", " \u3000Office\r\n\t-\x00\x1f东 \n"},
			TrayState{"en_US", "online", "Office-东"},
		},
		{
			"cap by rune count",
			TrayState{"zh_CN", "offline", "\t" + longLabel + "🙂"},
			TrayState{"zh_CN", "offline", longLabel},
		},
		{
			"fall back on invalid settings",
			TrayState{"en-US", "unknown", "\r\n\t\x00"},
			TrayState{Locale: "zh_CN", ConnectionStatus: "checking"},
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
			in := TrayState{"zh_CN", tt.status, tt.server}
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
	initial := formatTrayLabels(normalizeTrayState(TrayState{}))
	controller := &Tray{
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
			controller.Update(TrayState{ConnectionStatus: "online", ServerLabel: strconv.Itoa(i + 1)})
		})
	}
	workers.Wait()
	latest := TrayState{Locale: "en_US", ConnectionStatus: "online", ServerLabel: "Office"}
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
	controller.Update(TrayState{ConnectionStatus: "offline"})
	controller.Update(latest)
	if len(jobs) != 1 {
		t.Fatalf("queued updates after reverting = %d, want 1", len(jobs))
	}
	jobs[0]()
	if len(refreshed) != 1 {
		t.Errorf("reverting to the visible state refreshed the menu: %+v", refreshed)
	}
}
