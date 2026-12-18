package bridge

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/opensoha/soha-connect/internal/desktop"
)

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
			host := &Host{}
			calls := 0
			if !test.unwired {
				host.setTrayStateUpdate(func(in desktop.TrayState) {
					want := desktop.TrayState{Locale: "en_US", ConnectionStatus: "online", ServerLabel: "Office"}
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
