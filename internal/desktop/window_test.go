package desktop

import (
	"reflect"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

type recordingWindow struct {
	calls []string
}

func (window *recordingWindow) Restore() { window.calls = append(window.calls, "restore") }
func (window *recordingWindow) Show() application.Window {
	window.calls = append(window.calls, "show")
	return nil
}
func (window *recordingWindow) Focus() { window.calls = append(window.calls, "focus") }

func TestActivateMainWindowRestoresShowsAndFocuses(t *testing.T) {
	window := &recordingWindow{}
	ActivateMainWindow(window)

	if want := []string{"restore", "show", "focus"}; !reflect.DeepEqual(window.calls, want) {
		t.Fatalf("activation calls = %v, want %v", window.calls, want)
	}
}

func TestWindowControlCustomPlatform(t *testing.T) {
	for platform, want := range map[string]bool{"darwin": false, "windows": true, "linux": true, "other": false} {
		t.Run(platform, func(t *testing.T) {
			if got := CustomWindowControls(platform); got != want {
				t.Errorf("customWindowControlsForPlatform(%q) = %t, want %t", platform, got, want)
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
