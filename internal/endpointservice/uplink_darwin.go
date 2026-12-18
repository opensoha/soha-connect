//go:build darwin && cgo

package endpointservice

import "golang.org/x/sys/unix"

func uplinkFingerprint() (string, error) {
	adapters, err := darwinNativeInterfaces()
	if err != nil {
		return "", err
	}
	network, err := darwinNativeNetworkRead()
	if err != nil {
		return "", err
	}
	verifyDarwinPhysicalInterfaces(adapters, network)
	routes, err := darwinNativeRoutes(adapters)
	if err != nil {
		return "", err
	}
	for i, r := range routes {
		if r.Flags&unix.RTF_IFSCOPE != 0 || r.Flags&unix.RTF_UP == 0 {
			routes[i] = nativeRoute{}
		}
	}
	return physicalUplinkFingerprint(routes), nil
}
