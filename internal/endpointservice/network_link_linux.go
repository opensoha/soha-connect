//go:build linux

package endpointservice

import (
	"context"
	"net/netip"
	"slices"
	"strings"

	"github.com/godbus/dbus/v5"
)

const (
	nmActiveConnectionInterface = nmName + ".Connection.Active"
	nmDeviceInterface           = nmName + ".Device"
	nmActiveConnectionActivated = 2
	nmDeviceEthernet            = 1
	nmDeviceWiFi                = 2
)

type LinuxNetworkLink struct {
	Medium        string
	OpenWiFiSSID  string
	InterfaceName string
	IPAddress     string
	Gateway       string
	DNSServers    []string
}

type nmPropertyReader interface {
	get(context.Context, dbus.ObjectPath, string, string) (any, error)
	ownerCurrent(context.Context) error
}

type nmPrimaryLink struct {
	connection, device dbus.ObjectPath
	connectionType     string
	default4, default6 bool
}

func ObserveLinuxNetworkLink(ctx context.Context) (LinuxNetworkLink, bool) {
	ops, err := newNMDBusOps(ctx)
	if err != nil {
		return LinuxNetworkLink{}, false
	}
	defer ops.Close()
	return observeLinuxNetworkLink(ctx, ops)
}

func observeLinuxNetworkLink(ctx context.Context, reader nmPropertyReader) (LinuxNetworkLink, bool) {
	primary, ok := readNMPrimaryLink(ctx, reader)
	if !ok {
		return LinuxNetworkLink{}, false
	}
	name, ok := readNMProperty[string](ctx, reader, primary.device, nmDeviceInterface, "Interface")
	if !ok || name == "" || len(name) >= 16 || strings.ContainsAny(name, "/:\x00 \t\r\n") {
		return LinuxNetworkLink{}, false
	}
	deviceType, ok := readNMProperty[uint32](ctx, reader, primary.device, nmDeviceInterface, "DeviceType")
	if !ok {
		return LinuxNetworkLink{}, false
	}
	link := LinuxNetworkLink{InterfaceName: name, DNSServers: []string{}}
	switch {
	case deviceType == nmDeviceEthernet && primary.connectionType == "802-3-ethernet":
		link.Medium = "wired"
	case deviceType == nmDeviceWiFi && primary.connectionType == "802-11-wireless":
		link.Medium = "wifi"
	default:
		return LinuxNetworkLink{}, false
	}
	if primary.default4 {
		link.readIP(ctx, reader, primary.connection, false)
	}
	if primary.default6 {
		link.readIP(ctx, reader, primary.connection, true)
	}
	if link.IPAddress == "" {
		return LinuxNetworkLink{}, false
	}
	if link.Medium == "wifi" {
		link.OpenWiFiSSID = observeOpenWiFiSSID(ctx, reader, primary.device)
	}

	// Do not project observations from a connection or service that changed mid-read.
	after, ok := readNMPrimaryLink(ctx, reader)
	if !ok || after != primary || reader.ownerCurrent(ctx) != nil {
		return LinuxNetworkLink{}, false
	}
	return link, true
}

func readNMPrimaryLink(ctx context.Context, reader nmPropertyReader) (nmPrimaryLink, bool) {
	connection, ok := readNMProperty[dbus.ObjectPath](ctx, reader, nmRoot, nmName, "PrimaryConnection")
	if !ok || !nmLinkObjectPath(connection) {
		return nmPrimaryLink{}, false
	}
	state, ok := readNMProperty[uint32](ctx, reader, connection, nmActiveConnectionInterface, "State")
	if !ok || state != nmActiveConnectionActivated {
		return nmPrimaryLink{}, false
	}
	connectionType, ok := readNMProperty[string](ctx, reader, connection, nmActiveConnectionInterface, "Type")
	if !ok {
		return nmPrimaryLink{}, false
	}
	default4, ok4 := readNMProperty[bool](ctx, reader, connection, nmActiveConnectionInterface, "Default")
	default6, ok6 := readNMProperty[bool](ctx, reader, connection, nmActiveConnectionInterface, "Default6")
	if !ok4 || !ok6 || (!default4 && !default6) {
		return nmPrimaryLink{}, false
	}
	devices, ok := readNMProperty[[]dbus.ObjectPath](ctx, reader, connection, nmActiveConnectionInterface, "Devices")
	if !ok || len(devices) != 1 || !nmLinkObjectPath(devices[0]) {
		return nmPrimaryLink{}, false
	}
	active, ok := readNMProperty[dbus.ObjectPath](ctx, reader, devices[0], nmDeviceInterface, "ActiveConnection")
	if !ok || active != connection {
		return nmPrimaryLink{}, false
	}
	return nmPrimaryLink{connection: connection, device: devices[0], connectionType: connectionType, default4: default4, default6: default6}, true
}

func (link *LinuxNetworkLink) readIP(ctx context.Context, reader nmPropertyReader, connection dbus.ObjectPath, ipv6 bool) {
	key := "Ip4Config"
	ipInterface := nmName + ".IP4Config"
	if ipv6 {
		key = "Ip6Config"
		ipInterface = nmName + ".IP6Config"
	}
	path, ok := readNMProperty[dbus.ObjectPath](ctx, reader, connection, nmActiveConnectionInterface, key)
	if !ok || !nmLinkObjectPath(path) {
		return
	}
	if link.IPAddress == "" {
		addresses, _ := readNMProperty[[]map[string]dbus.Variant](ctx, reader, path, ipInterface, "AddressData")
		for _, values := range addresses {
			ip := nmVariantAddress(values)
			if ip.IsGlobalUnicast() && nmUsableAddress(ip) && ip.Is6() == ipv6 {
				link.IPAddress = ip.String()
				gateway, _ := readNMProperty[string](ctx, reader, path, ipInterface, "Gateway")
				if gw, err := netip.ParseAddr(gateway); err == nil && nmUsableAddress(gw) && gw.Is6() == ipv6 {
					link.Gateway = gw.String()
				}
				break
			}
		}
	}
	if ipv6 {
		nameservers, _ := readNMProperty[[][]byte](ctx, reader, path, ipInterface, "Nameservers")
		for _, raw := range nameservers {
			if ip, ok := netip.AddrFromSlice(raw); ok && ip.Is6() && !ip.Is4In6() {
				link.addDNS(ip)
			}
		}
		return
	}
	nameservers, _ := readNMProperty[[]map[string]dbus.Variant](ctx, reader, path, ipInterface, "NameserverData")
	for _, values := range nameservers {
		if ip := nmVariantAddress(values); ip.Is4() {
			link.addDNS(ip)
		}
	}
}

func nmVariantAddress(values map[string]dbus.Variant) netip.Addr {
	address, _ := values["address"].Value().(string)
	ip, _ := netip.ParseAddr(address)
	return ip
}

func (link *LinuxNetworkLink) addDNS(ip netip.Addr) {
	if len(link.DNSServers) < 8 && nmUsableAddress(ip) && !slices.Contains(link.DNSServers, ip.String()) {
		link.DNSServers = append(link.DNSServers, ip.String())
	}
}

func nmUsableAddress(ip netip.Addr) bool {
	return ip.IsValid() && !ip.IsUnspecified() && !ip.IsMulticast() && !ip.Is4In6() && ip.Zone() == ""
}

func readNMProperty[T any](ctx context.Context, reader nmPropertyReader, path dbus.ObjectPath, iface, key string) (T, bool) {
	value, err := reader.get(ctx, path, iface, key)
	typed, ok := value.(T)
	return typed, err == nil && ok
}

func nmLinkObjectPath(path dbus.ObjectPath) bool {
	return path != "/" && path.IsValid()
}
