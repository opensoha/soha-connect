//go:build !windows

package updater

func installedWindowsUpdateFormat(_ string) string { return "" }
