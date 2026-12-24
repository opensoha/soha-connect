package bridge

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/opensoha/soha-connect/internal/desktop"
)

type fakeBridgeShortcutRegistrar struct {
	registered map[string]func()
	reject     map[string]error
}

func (f *fakeBridgeShortcutRegistrar) Register(accel string, cb func()) error {
	if err, ok := f.reject[accel]; ok {
		return err
	}
	f.registered[accel] = cb
	return nil
}

func (f *fakeBridgeShortcutRegistrar) Unregister(accel string) error {
	delete(f.registered, accel)
	return nil
}

func TestHostGlobalShortcut(t *testing.T) {
	reg := &fakeBridgeShortcutRegistrar{
		registered: make(map[string]func()),
		reject:     map[string]error{"CmdOrCtrl+Alt+Z": errors.New("occupied")},
	}
	ctrl := desktop.NewGlobalShortcutController(reg, func() {})
	host := &Host{}
	host.setGlobalShortcut(ctrl)

	// GET initial state
	getReq := httptest.NewRequest(http.MethodGet, hostPrefix+"/host/global-shortcut", nil)
	getReq.Header.Set("X-Wails-Window-Id", "1")
	getRes := httptest.NewRecorder()
	host.ServeHTTP(getRes, getReq)
	if getRes.Code != http.StatusOK {
		t.Fatalf("GET status=%d body=%s", getRes.Code, getRes.Body)
	}

	// POST untrusted origin
	untrusted := newJSONRequest(http.MethodPost, hostPrefix+"/host/global-shortcut", `{"accelerator":"CmdOrCtrl+Alt+S"}`)
	untrusted.Header.Set("Content-Type", "application/json")
	untrusted.Header.Set("Origin", "https://evil.example")
	untrusted.Header.Set("X-Wails-Window-Id", "1")
	res := httptest.NewRecorder()
	host.ServeHTTP(res, untrusted)
	if res.Code != http.StatusForbidden {
		t.Fatalf("untrusted status=%d body=%s", res.Code, res.Body)
	}

	// POST invalid bare key -> 400
	invalid := newJSONRequest(http.MethodPost, hostPrefix+"/host/global-shortcut", `{"accelerator":"S"}`)
	invalid.Header.Set("Content-Type", "application/json")
	res = httptest.NewRecorder()
	host.ServeHTTP(res, invalid)
	if res.Code != http.StatusBadRequest {
		t.Fatalf("invalid status=%d body=%s", res.Code, res.Body)
	}

	// POST valid -> 200
	valid := newJSONRequest(http.MethodPost, hostPrefix+"/host/global-shortcut", `{"accelerator":"Option+Cmd+s"}`)
	valid.Header.Set("Content-Type", "application/json")
	res = httptest.NewRecorder()
	host.ServeHTTP(res, valid)
	if res.Code != http.StatusOK {
		t.Fatalf("valid status=%d body=%s", res.Code, res.Body)
	}
	var payload struct {
		Data desktop.GlobalShortcutState `json:"data"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if payload.Data.Accelerator != "CmdOrCtrl+Alt+S" || !payload.Data.Registered || !payload.Data.Supported {
		t.Fatalf("unexpected state: %+v", payload.Data)
	}

	// POST conflict -> 409 and rollback preserved
	conflict := newJSONRequest(http.MethodPost, hostPrefix+"/host/global-shortcut", `{"accelerator":"CmdOrCtrl+Alt+Z"}`)
	conflict.Header.Set("Content-Type", "application/json")
	res = httptest.NewRecorder()
	host.ServeHTTP(res, conflict)
	if res.Code != http.StatusConflict {
		t.Fatalf("conflict status=%d body=%s", res.Code, res.Body)
	}
	if _, ok := reg.registered["CmdOrCtrl+Alt+S"]; !ok {
		t.Fatal("expected previous binding retained after conflict")
	}

	// POST empty string -> disable
	disable := newJSONRequest(http.MethodPost, hostPrefix+"/host/global-shortcut", `{"accelerator":""}`)
	disable.Header.Set("Content-Type", "application/json")
	res = httptest.NewRecorder()
	host.ServeHTTP(res, disable)
	if res.Code != http.StatusOK || len(reg.registered) != 0 {
		t.Fatalf("disable status=%d registered=%v", res.Code, reg.registered)
	}
}
