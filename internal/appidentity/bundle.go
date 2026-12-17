package appidentity

const (
	DisplayName              = "Soha Connect"
	MacBundleName            = DisplayName + ".app"
	MacInstalledBundle       = "/Applications/" + MacBundleName
	MacLegacyInstalledBundle = "/Applications/Soha.app"
	MacUI                    = "/Contents/MacOS/soha-app"
	MacHelper                = "/Contents/Library/Helpers/soha-app-service"
)

// Wails replaces the installed bundle in place, retaining the previous name on upgrade.
func InstalledMacBundle(executable, component string) string {
	if component != MacUI && component != MacHelper {
		return ""
	}
	for _, bundle := range []string{MacInstalledBundle, MacLegacyInstalledBundle} {
		if executable == bundle+component {
			return bundle
		}
	}
	return ""
}
