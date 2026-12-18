//go:build linux

package inventory

import (
	"context"
	"time"

	"github.com/opensoha/soha-connect/internal/endpointservice"
)

func collectPlatformFacts() (string, DeviceFacts) {
	return "unknown", DeviceFacts{OSName: "linux"}
}

func CollectLinkStatus() LinkStatus {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	link, ok := endpointservice.ObserveLinuxNetworkLink(ctx)
	if !ok {
		return observedNetworkAddress()
	}
	return LinkStatus{
		Known: true, Connected: true, Medium: link.Medium, OpenWiFiSSID: link.OpenWiFiSSID,
		InterfaceName: link.InterfaceName, IPAddress: link.IPAddress, Gateway: link.Gateway,
		DNSServers: link.DNSServers,
	}
}
