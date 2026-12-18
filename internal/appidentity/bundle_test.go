package appidentity

import "testing"

func TestInstalledMacBundle(t *testing.T) {
	for _, component := range []string{MacUI, MacHelper} {
		const current = "/Applications/Soha Connect.app"
		if got := InstalledMacBundle(current+component, component); got != current {
			t.Errorf("unexpected bundle for %s: %q", component, got)
		}
		if got := InstalledMacBundle("/Applications/Soha.app"+component, component); got != "" {
			t.Errorf("unexpected old bundle %q", got)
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
