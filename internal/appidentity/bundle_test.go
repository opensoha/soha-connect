package appidentity

import "testing"

func TestInstalledMacBundle(t *testing.T) {
	for _, root := range []string{"/Applications/Soha Connect.app", "/Applications/Soha.app"} {
		for _, item := range []struct{ path, component string }{
			{"/Contents/MacOS/soha-app", MacUI},
			{"/Contents/Library/Helpers/soha-app-service", MacHelper},
		} {
			if got := InstalledMacBundle(root+item.path, item.component); got != root {
				t.Errorf("bundle for %q = %q, want %q", root+item.path, got, root)
			}
		}
	}
	for _, path := range []string{
		"/Applications/Soha Connect.dev.app" + MacUI,
		"/Applications/Soha Connect.app/../Soha.app" + MacUI,
		"/Applications/Soha Connect.app" + MacHelper,
		"/Applications/Soha Connect.app" + MacUI + ".bak",
		"/Users/test/Applications/Soha Connect.app" + MacUI,
		"/tmp/Soha Connect.app" + MacUI,
	} {
		if got := InstalledMacBundle(path, MacUI); got != "" {
			t.Errorf("unexpected bundle %q for %q", got, path)
		}
	}
}
