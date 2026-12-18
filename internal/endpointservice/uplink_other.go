//go:build !windows && (!darwin || !cgo)

package endpointservice

import (
	"crypto/sha256"
	"fmt"
	"net"
	"net/netip"
	"slices"
	"strings"
)

func uplinkFingerprint() (string, error) {
	interfaces, err := net.Interfaces()
	if err != nil {
		return "", err
	}
	values := []string{}
	for _, adapter := range interfaces {
		name := strings.ToLower(adapter.Name)
		if adapter.Flags&net.FlagUp == 0 || adapter.Flags&net.FlagLoopback != 0 || name == strings.ToLower(endpointInterfaceName) || name == "sohamihomo" || strings.HasPrefix(name, "utun") {
			continue
		}
		addresses, err := adapter.Addrs()
		if err != nil {
			return "", err
		}
		for _, raw := range addresses {
			prefix, err := netip.ParsePrefix(raw.String())
			if err == nil && prefix.Addr().IsGlobalUnicast() {
				values = append(values, fmt.Sprintf("%d/%s/%s", adapter.Index, adapter.HardwareAddr, prefix))
			}
		}
	}
	slices.Sort(values)
	return fmt.Sprintf("%x", sha256.Sum256([]byte(strings.Join(values, "\n")))), nil
}
