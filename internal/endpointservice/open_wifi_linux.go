//go:build linux

package endpointservice

import (
	"bytes"
	"context"
	"unicode/utf8"

	"github.com/godbus/dbus/v5"
)

const (
	openWiFiWirelessInterface    = "org.freedesktop.NetworkManager.Device.Wireless"
	openWiFiAccessPointInterface = "org.freedesktop.NetworkManager.AccessPoint"
	nmWiFiInfrastructureMode     = 2
	nmAccessPointPrivacy         = 1
)

func observeOpenWiFiSSID(ctx context.Context, reader nmPropertyReader, device dbus.ObjectPath) string {
	accessPoint, ok := readNMProperty[dbus.ObjectPath](ctx, reader, device, openWiFiWirelessInterface, "ActiveAccessPoint")
	if !ok || !nmLinkObjectPath(accessPoint) {
		return ""
	}

	mode, ok := readNMProperty[uint32](ctx, reader, accessPoint, openWiFiAccessPointInterface, "Mode")
	if !ok || mode != nmWiFiInfrastructureMode {
		return ""
	}
	flags, ok := readNMProperty[uint32](ctx, reader, accessPoint, openWiFiAccessPointInterface, "Flags")
	if !ok || flags&nmAccessPointPrivacy != 0 {
		return ""
	}
	for _, property := range []string{"WpaFlags", "RsnFlags"} {
		security, ok := readNMProperty[uint32](ctx, reader, accessPoint, openWiFiAccessPointInterface, property)
		if !ok || security != 0 {
			return ""
		}
	}
	ssid, ok := readNMProperty[[]byte](ctx, reader, accessPoint, openWiFiAccessPointInterface, "Ssid")
	if !ok || len(ssid) == 0 || len(ssid) > 32 || !utf8.Valid(ssid) || bytes.IndexByte(ssid, 0) >= 0 {
		return ""
	}

	accessPointAfter, ok := readNMProperty[dbus.ObjectPath](ctx, reader, device, openWiFiWirelessInterface, "ActiveAccessPoint")
	if !ok || accessPointAfter != accessPoint {
		return ""
	}
	return string(ssid)
}
