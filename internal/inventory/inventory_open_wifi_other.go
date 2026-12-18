//go:build !darwin && !linux && !windows

package inventory

func observeCurrentOpenWiFiSSID() string { return "" }
