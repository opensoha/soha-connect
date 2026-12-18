//go:build darwin && !cgo

package inventory

func observeOpenWiFiSSID(string) string { return "" }
