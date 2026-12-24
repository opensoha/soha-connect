package desktop

import (
	"errors"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

type fakeShortcutRegistrar struct {
	registered map[string]func()
	reject     map[string]error
	unregLog   []string
}

func newFakeShortcutRegistrar() *fakeShortcutRegistrar {
	return &fakeShortcutRegistrar{
		registered: make(map[string]func()),
		reject:     make(map[string]error),
	}
}

func (f *fakeShortcutRegistrar) Register(accel string, cb func()) error {
	if err, ok := f.reject[accel]; ok {
		return err
	}
	f.registered[accel] = cb
	return nil
}

func (f *fakeShortcutRegistrar) Unregister(accel string) error {
	f.unregLog = append(f.unregLog, accel)
	delete(f.registered, accel)
	return nil
}

type fakeToggleWindow struct {
	visible  bool
	focused  bool
	hidden   int
	restored int
	shown    int
	focusCnt int
}

func (w *fakeToggleWindow) IsVisible() bool            { return w.visible }
func (w *fakeToggleWindow) IsFocused() bool            { return w.focused }
func (w *fakeToggleWindow) Hide() application.Window   { w.hidden++; w.visible = false; w.focused = false; return nil }
func (w *fakeToggleWindow) Restore()                   { w.restored++ }
func (w *fakeToggleWindow) Show() application.Window   { w.shown++; w.visible = true; return nil }
func (w *fakeToggleWindow) Focus()                     { w.focusCnt++; w.focused = true }

type fakeAppShower struct{ calls int }

func (a *fakeAppShower) Show() { a.calls++ }

func TestNormalizeGlobalAccelerator(t *testing.T) {
	tests := []struct {
		in   string
		want string
		bad  bool
	}{
		{"", "", false},
		{"  ", "", false},
		{"CmdOrCtrl+Alt+S", "CmdOrCtrl+Alt+S", false},
		{"shift+option+command+k", "CmdOrCtrl+Alt+Shift+K", false},
		{"ctrl+alt+space", "Ctrl+Alt+Space", false},
		{"Alt+f4", "Alt+F4", false},
		{"S", "", true},
		{"CmdOrCtrl+", "", true},
		{"Cmd+Command+S", "", true},
		{"Banana+S", "", true},
		{"CmdOrCtrl+UnknownKey", "", true},
	}
	for _, tt := range tests {
		got, err := NormalizeGlobalAccelerator(tt.in)
		if tt.bad {
			if err == nil {
				t.Errorf("NormalizeGlobalAccelerator(%q) expected error, got %q", tt.in, got)
			}
			continue
		}
		if err != nil || got != tt.want {
			t.Errorf("NormalizeGlobalAccelerator(%q) = (%q, %v), want (%q, nil)", tt.in, got, err, tt.want)
		}
	}
}

func TestGlobalShortcutControllerLifecycleAndRollback(t *testing.T) {
	reg := newFakeShortcutRegistrar()
	fired := 0
	ctrl := NewGlobalShortcutController(reg, func() { fired++ })

	state, err := ctrl.Set("Option+Cmd+s")
	if err != nil || !state.Registered || !state.Supported || state.Accelerator != "CmdOrCtrl+Alt+S" {
		t.Fatalf("initial Set = (%+v, %v)", state, err)
	}
	if _, ok := reg.registered["CmdOrCtrl+Alt+S"]; !ok {
		t.Fatal("expected CmdOrCtrl+Alt+S registered")
	}

	// Update to another valid shortcut
	state, err = ctrl.Set("Ctrl+Shift+G")
	if err != nil || !state.Registered || state.Accelerator != "Ctrl+Shift+G" {
		t.Fatalf("update Set = (%+v, %v)", state, err)
	}
	if _, ok := reg.registered["CmdOrCtrl+Alt+S"]; ok {
		t.Fatal("old shortcut should be unregistered")
	}

	// Conflict triggers rollback to Ctrl+Shift+G
	reg.reject["CmdOrCtrl+Alt+K"] = errors.New("already in use")
	state, err = ctrl.Set("CmdOrCtrl+Alt+K")
	if err == nil {
		t.Fatal("expected conflict error")
	}
	if !state.Registered || state.Accelerator != "Ctrl+Shift+G" || state.Error == "" {
		t.Fatalf("expected rollback to Ctrl+Shift+G, got %+v", state)
	}
	if _, ok := reg.registered["Ctrl+Shift+G"]; !ok {
		t.Fatal("expected previous binding restored")
	}

	// Disable with empty string
	state, err = ctrl.Set("")
	if err != nil || state.Registered || state.Accelerator != "" || state.Error != "" {
		t.Fatalf("disable Set = (%+v, %v)", state, err)
	}
	if len(reg.registered) != 0 {
		t.Fatalf("expected no active shortcuts, got %v", reg.registered)
	}
}

func TestToggleMainWindow(t *testing.T) {
	app := &fakeAppShower{}
	win := &fakeToggleWindow{visible: true, focused: true}

	// Visible + focused -> hide
	ToggleMainWindow(app, win)
	if win.hidden != 1 || win.visible || app.calls != 0 {
		t.Fatalf("expected hide, got win=%+v app=%+v", win, app)
	}

	// Hidden -> show + activate
	ToggleMainWindow(app, win)
	if app.calls != 1 || win.restored != 1 || win.shown != 1 || win.focusCnt != 1 || !win.visible || !win.focused {
		t.Fatalf("expected show+activate, got win=%+v app=%+v", win, app)
	}

	// Visible + unfocused -> show + activate
	win.focused = false
	ToggleMainWindow(app, win)
	if app.calls != 2 || win.focusCnt != 2 || !win.focused {
		t.Fatalf("expected re-focus, got win=%+v app=%+v", win, app)
	}
}

type errUnregisterRegistrar struct {
	fakeShortcutRegistrar
	unregErr error
}

func (r *errUnregisterRegistrar) Unregister(accelerator string) error {
	if r.unregErr != nil {
		return r.unregErr
	}
	return r.fakeShortcutRegistrar.Unregister(accelerator)
}

func TestGlobalShortcutControllerToleratesAlreadyUnregisteredOnDisable(t *testing.T) {
	reg := &errUnregisterRegistrar{
		fakeShortcutRegistrar: fakeShortcutRegistrar{registered: map[string]func(){}},
		unregErr:              errors.New("shortcut is not registered"),
	}
	ctrl := NewGlobalShortcutController(reg, func() {})
	if _, err := ctrl.Set("CmdOrCtrl+Alt+S"); err != nil {
		t.Fatal(err)
	}
	state, err := ctrl.Set("")
	if err != nil || state.Registered || state.Accelerator != "" {
		t.Fatalf("expected clean disable on stale registration, got state=%+v err=%v", state, err)
	}
}
