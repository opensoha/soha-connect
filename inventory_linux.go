//go:build linux

package main

import (
	"context"
	"time"

	"github.com/opensoha/soha-connect/internal/endpointservice"
)

func collectPlatformFacts() (string, EndpointDeviceReportedFacts) {
	return "unknown", EndpointDeviceReportedFacts{OSName: "linux"}
}

func collectNetworkLinkStatus() NetworkLinkStatus {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	link, ok := endpointservice.ObserveLinuxNetworkLink(ctx)
	if !ok {
		return observedNetworkAddress()
	}
	return NetworkLinkStatus{
		Known: true, Connected: true, Medium: link.Medium, OpenWiFiSSID: link.OpenWiFiSSID,
		InterfaceName: link.InterfaceName, IPAddress: link.IPAddress, Gateway: link.Gateway,
		DNSServers: link.DNSServers,
	}
}
