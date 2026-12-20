//go:build !darwin && !linux && !windows

package inventory

import "runtime"

func collectPlatformFacts() (string, DeviceFacts) {
	return inferDeviceType(runtime.GOOS, "", false), DeviceFacts{OSName: runtime.GOOS}
}

func CollectLinkStatus() LinkStatus {
	status := observedNetworkAddress()
	if status.Connected {
		if ssid := observeCurrentOpenWiFiSSID(); ssid != "" {
			status.Medium = "wifi"
			status.OpenWiFiSSID = ssid
		}
	}
	return status
}
