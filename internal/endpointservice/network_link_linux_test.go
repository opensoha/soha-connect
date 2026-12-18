//go:build linux

package endpointservice

import (
	"context"
	"net/netip"
	"reflect"
	"testing"

	"github.com/godbus/dbus/v5"
)

func nmAddressData(addresses ...string) []map[string]dbus.Variant {
	rows := make([]map[string]dbus.Variant, len(addresses))
	for i, address := range addresses {
		rows[i] = map[string]dbus.Variant{"address": dbus.MakeVariant(address)}
	}
	return rows
}

func TestObserveLinuxNetworkLinkDualStackWired(t *testing.T) {
	r := newOpenWiFiTestReader()
	r.set(openWiFiTestPrimary, nmActiveConnectionInterface, "Type", "802-3-ethernet")
	r.set(openWiFiTestPrimary, nmActiveConnectionInterface, "Default", true)
	r.set(openWiFiTestDevice, nmDeviceInterface, "DeviceType", uint32(nmDeviceEthernet))
	r.set(openWiFiTestDevice, nmDeviceInterface, "Interface", "enp2s0")
	r.set(nmTestIP4Config, nmName+".IP4Config", "AddressData", nmAddressData("invalid", "169.254.1.2", "192.0.2.20"))
	r.set(nmTestIP4Config, nmName+".IP4Config", "Gateway", "192.0.2.1")
	r.set(nmTestIP4Config, nmName+".IP4Config", "NameserverData", nmAddressData("192.0.2.53", "192.0.2.53", "224.0.0.1"))
	r.set(nmTestIP6Config, nmName+".IP6Config", "Nameservers", [][]byte{netip.MustParseAddr("2001:db8::53").AsSlice()})
	got, ok := observeLinuxNetworkLink(context.Background(), r)
	want := LinuxNetworkLink{
		Medium: "wired", InterfaceName: "enp2s0", IPAddress: "192.0.2.20", Gateway: "192.0.2.1",
		DNSServers: []string{"192.0.2.53", "2001:db8::53"},
	}
	if !ok || !reflect.DeepEqual(got, want) {
		t.Fatalf("link = %+v, %v, want %+v", got, ok, want)
	}
}

func TestObserveLinuxNetworkLinkProtectedIPv6WiFi(t *testing.T) {
	r := newOpenWiFiTestReader()
	r.set(openWiFiTestAccessPt, openWiFiAccessPointInterface, "RsnFlags", uint32(1))
	r.set(nmTestIP6Config, nmName+".IP6Config", "Gateway", "fe80::1")
	got, ok := observeLinuxNetworkLink(context.Background(), r)
	want := LinuxNetworkLink{
		Medium: "wifi", InterfaceName: "wlp5s0", IPAddress: "2001:db8::20", Gateway: "fe80::1",
		DNSServers: []string{},
	}
	if !ok || !reflect.DeepEqual(got, want) {
		t.Fatalf("link = %+v, %v, want %+v", got, ok, want)
	}
}

func TestObserveLinuxNetworkLinkRejectsUnconfirmedDetails(t *testing.T) {
	for _, test := range []struct {
		name  string
		setup func(*openWiFiTestReader)
	}{
		{"virtual device", func(r *openWiFiTestReader) {
			r.set(openWiFiTestDevice, nmDeviceInterface, "DeviceType", uint32(16))
		}},
		{"missing address", func(r *openWiFiTestReader) {
			r.set(nmTestIP6Config, nmName+".IP6Config", "AddressData", nmAddressData("fe80::2", "::ffff:192.0.2.1"))
		}},
		{"default route changes", func(r *openWiFiTestReader) {
			r.before = func(k openWiFiTestKey, read int) {
				if k.key == "Default6" && read == 2 {
					r.set(openWiFiTestPrimary, nmActiveConnectionInterface, "Default6", false)
				}
			}
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			r := newOpenWiFiTestReader()
			test.setup(r)
			if got, ok := observeLinuxNetworkLink(context.Background(), r); ok {
				t.Fatalf("unexpected link evidence: %+v", got)
			}
		})
	}
}
