package appidentity

const (
	DisplayName        = "Soha Connect"
	MacBundleName      = DisplayName + ".app"
	MacInstalledBundle = "/Applications/" + MacBundleName
	MacUI              = "/Contents/MacOS/soha-app"
	MacHelper          = "/Contents/Library/Helpers/soha-app-service"
)

func InstalledMacBundle(executable, component string) string {
	if (component == MacUI || component == MacHelper) && executable == MacInstalledBundle+component {
		return MacInstalledBundle
	}
	return ""
}
