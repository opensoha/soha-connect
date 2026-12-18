package endpointservice

import "golang.org/x/sys/windows"

func uplinkFingerprint() (string, error) {
	routes, err := winNativeRoutes()
	if err != nil {
		return "", err
	}
	for i, r := range routes {
		if r.Destination.Bits() != 0 || r.Interface.Kind != "physical" {
			continue
		}
		row := windows.MibIpInterfaceRow{InterfaceIndex: r.Interface.Index, Family: windows.AF_INET}
		if r.Destination.Addr().Is6() {
			row.Family = windows.AF_INET6
		}
		if err := windows.GetIpInterfaceEntry(&row); err != nil {
			return "", err
		}
		routes[i].Metric += row.Metric
	}
	return physicalUplinkFingerprint(routes), nil
}
