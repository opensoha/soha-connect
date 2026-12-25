package inventory

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net"
	"net/netip"
	"runtime"
	"sort"
	"strings"
	"time"
)

type DeviceFacts struct {
	OSName            string                     `json:"osName,omitempty"`
	OSVersion         string                     `json:"osVersion,omitempty"`
	OSBuild           string                     `json:"osBuild,omitempty"`
	Architecture      string                     `json:"architecture"`
	Manufacturer      string                     `json:"manufacturer,omitempty"`
	Model             string                     `json:"model,omitempty"`
	SerialNumber      string                     `json:"serialNumber,omitempty"`
	AgentVersion      string                     `json:"agentVersion"`
	CollectedAt       time.Time                  `json:"collectedAt"`
	NetworkInterfaces []EndpointNetworkInterface `json:"networkInterfaces"`
	HardwareProfile   *HardwareProfile           `json:"hardwareProfile,omitempty"`
	FactsFingerprint  string                     `json:"factsFingerprint,omitempty"`
}

type HardwareProfile struct {
	HardwareUUID  string         `json:"hardwareUuid,omitempty"`
	CPUModel      string         `json:"cpuModel,omitempty"`
	CPUCores      int            `json:"cpuCores,omitempty"`
	MemoryBytes   int64          `json:"memoryBytes,omitempty"`
	MemoryModules []MemoryModule `json:"memoryModules,omitempty"`
	Disks         []DiskInfo     `json:"disks,omitempty"`
	Displays      []DisplayInfo  `json:"displays,omitempty"`
}

type MemoryModule struct {
	Slot         string `json:"slot,omitempty"`
	SizeBytes    int64  `json:"sizeBytes"`
	Manufacturer string `json:"manufacturer,omitempty"`
	SerialNumber string `json:"serialNumber,omitempty"`
}

type DiskInfo struct {
	Model        string `json:"model,omitempty"`
	SizeBytes    int64  `json:"sizeBytes"`
	SerialNumber string `json:"serialNumber,omitempty"`
	BusType      string `json:"busType,omitempty"`
}

type DisplayInfo struct {
	Manufacturer string `json:"manufacturer,omitempty"`
	Model        string `json:"model,omitempty"`
	SerialNumber string `json:"serialNumber,omitempty"`
	IsInternal   bool   `json:"isInternal"`
	YearOfMfg    int    `json:"yearOfMfg,omitempty"`
}

type EndpointNetworkInterface struct {
	Name          string   `json:"name"`
	DisplayName   string   `json:"displayName,omitempty"`
	Kind          string   `json:"kind"`
	Status        string   `json:"status"`
	MACAddress    string   `json:"macAddress,omitempty"`
	IPv4Addresses []string `json:"ipv4Addresses"`
	IPv6Addresses []string `json:"ipv6Addresses"`
	DNSServers    []string `json:"dnsServers,omitempty"`
}

type LinkStatus struct {
	Known         bool     `json:"known,omitempty"`
	Connected     bool     `json:"connected"`
	Medium        string   `json:"medium,omitempty"`
	OpenWiFiSSID  string   `json:"openWifiSsid,omitempty"`
	InterfaceName string   `json:"interfaceName,omitempty"`
	IPAddress     string   `json:"ipAddress,omitempty"`
	Gateway       string   `json:"gateway,omitempty"`
	DNSServers    []string `json:"dnsServers"`
}

func observedNetworkAddress() LinkStatus {
	interfaces, err := net.Interfaces()
	if err != nil {
		return LinkStatus{DNSServers: []string{}}
	}
	status := LinkStatus{Known: true, DNSServers: []string{}}
	for _, iface := range interfaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addresses, err := iface.Addrs()
		if err != nil {
			status.Known = false
			continue
		}
		if hasRoutableLinkAddress(addresses) {
			return LinkStatus{Known: true, Connected: true, DNSServers: []string{}}
		}
	}
	return status
}

func hasRoutableLinkAddress(addresses []net.Addr) bool {
	for _, addr := range addresses {
		prefix, err := netip.ParsePrefix(addr.String())
		if err == nil && prefix.Addr().Unmap().IsGlobalUnicast() {
			return true
		}
	}
	return false
}

func Collect(appVersion string, collectedAt time.Time) (string, DeviceFacts) {
	deviceType, facts := collectPlatformFacts()
	facts.Architecture = runtime.GOARCH
	facts.AgentVersion = appVersion
	facts.CollectedAt = collectedAt.UTC()
	facts.NetworkInterfaces = collectNetworkInterfaces()
	sanitizeDeviceFacts(&facts)
	facts.FactsFingerprint = ComputeFactsFingerprint(facts)
	return deviceType, facts
}

var dummySerialValues = map[string]struct{}{
	"to be filled by o.e.m.": {},
	"default string":         {},
	"system serial number":   {},
	"not specified":          {},
	"none":                   {},
	"n/a":                    {},
	"123456789":              {},
}

func IsDummySerial(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return true
	}
	lower := strings.ToLower(trimmed)
	if _, dummy := dummySerialValues[lower]; dummy {
		return true
	}
	compact := strings.ReplaceAll(lower, "-", "")
	if compact == "" {
		return true
	}
	allZero := true
	allF := true
	for i := 0; i < len(compact); i++ {
		c := compact[i]
		if c != '0' {
			allZero = false
		}
		if c != 'f' {
			allF = false
		}
		if !allZero && !allF {
			return false
		}
	}
	return true
}

func SanitizeSerialNumber(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if IsDummySerial(trimmed) {
		return ""
	}
	return trimmed
}

func sanitizeDeviceFacts(facts *DeviceFacts) {
	facts.SerialNumber = SanitizeSerialNumber(facts.SerialNumber)
	if facts.HardwareProfile == nil {
		return
	}
	facts.HardwareProfile.HardwareUUID = SanitizeSerialNumber(facts.HardwareProfile.HardwareUUID)
	for i := range facts.HardwareProfile.MemoryModules {
		facts.HardwareProfile.MemoryModules[i].SerialNumber = SanitizeSerialNumber(facts.HardwareProfile.MemoryModules[i].SerialNumber)
	}
	for i := range facts.HardwareProfile.Disks {
		facts.HardwareProfile.Disks[i].SerialNumber = SanitizeSerialNumber(facts.HardwareProfile.Disks[i].SerialNumber)
	}
	for i := range facts.HardwareProfile.Displays {
		facts.HardwareProfile.Displays[i].SerialNumber = SanitizeSerialNumber(facts.HardwareProfile.Displays[i].SerialNumber)
	}
}

type canonicalFacts struct {
	OSName            string              `json:"osName,omitempty"`
	OSVersion         string              `json:"osVersion,omitempty"`
	OSBuild           string              `json:"osBuild,omitempty"`
	Architecture      string              `json:"architecture"`
	Manufacturer      string              `json:"manufacturer,omitempty"`
	Model             string              `json:"model,omitempty"`
	SerialNumber      string              `json:"serialNumber,omitempty"`
	AgentVersion      string              `json:"agentVersion"`
	NetworkInterfaces []canonicalNetIface `json:"networkInterfaces"`
	HardwareProfile   *HardwareProfile    `json:"hardwareProfile,omitempty"`
}

type canonicalNetIface struct {
	Name        string `json:"name"`
	DisplayName string `json:"displayName,omitempty"`
	Kind        string `json:"kind"`
	MACAddress  string `json:"macAddress,omitempty"`
}

// ComputeFactsFingerprint returns a deterministic lowercase hex SHA-256 over
// canonicalized device facts excluding volatile fields (CollectedAt, IP
// addresses, DNS servers, link status, and FactsFingerprint itself).
func ComputeFactsFingerprint(facts DeviceFacts) string {
	ifaces := make([]canonicalNetIface, 0, len(facts.NetworkInterfaces))
	for _, item := range facts.NetworkInterfaces {
		ifaces = append(ifaces, canonicalNetIface{
			Name:        item.Name,
			DisplayName: item.DisplayName,
			Kind:        item.Kind,
			MACAddress:  strings.ToLower(strings.TrimSpace(item.MACAddress)),
		})
	}
	sort.Slice(ifaces, func(i, j int) bool {
		if ifaces[i].Name != ifaces[j].Name {
			return ifaces[i].Name < ifaces[j].Name
		}
		if ifaces[i].MACAddress != ifaces[j].MACAddress {
			return ifaces[i].MACAddress < ifaces[j].MACAddress
		}
		return ifaces[i].Kind < ifaces[j].Kind
	})

	var profile *HardwareProfile
	if facts.HardwareProfile != nil {
		p := HardwareProfile{
			HardwareUUID: SanitizeSerialNumber(facts.HardwareProfile.HardwareUUID),
			CPUModel:     strings.TrimSpace(facts.HardwareProfile.CPUModel),
			CPUCores:     facts.HardwareProfile.CPUCores,
			MemoryBytes:  facts.HardwareProfile.MemoryBytes,
		}
		if len(facts.HardwareProfile.MemoryModules) > 0 {
			mods := make([]MemoryModule, len(facts.HardwareProfile.MemoryModules))
			copy(mods, facts.HardwareProfile.MemoryModules)
			for i := range mods {
				mods[i].SerialNumber = SanitizeSerialNumber(mods[i].SerialNumber)
			}
			sort.Slice(mods, func(i, j int) bool {
				if mods[i].Slot != mods[j].Slot {
					return mods[i].Slot < mods[j].Slot
				}
				if mods[i].SerialNumber != mods[j].SerialNumber {
					return mods[i].SerialNumber < mods[j].SerialNumber
				}
				return mods[i].SizeBytes < mods[j].SizeBytes
			})
			p.MemoryModules = mods
		}
		if len(facts.HardwareProfile.Disks) > 0 {
			disks := make([]DiskInfo, len(facts.HardwareProfile.Disks))
			copy(disks, facts.HardwareProfile.Disks)
			for i := range disks {
				disks[i].SerialNumber = SanitizeSerialNumber(disks[i].SerialNumber)
			}
			sort.Slice(disks, func(i, j int) bool {
				if disks[i].Model != disks[j].Model {
					return disks[i].Model < disks[j].Model
				}
				if disks[i].SerialNumber != disks[j].SerialNumber {
					return disks[i].SerialNumber < disks[j].SerialNumber
				}
				return disks[i].SizeBytes < disks[j].SizeBytes
			})
			p.Disks = disks
		}
		if len(facts.HardwareProfile.Displays) > 0 {
			displays := make([]DisplayInfo, len(facts.HardwareProfile.Displays))
			copy(displays, facts.HardwareProfile.Displays)
			for i := range displays {
				displays[i].SerialNumber = SanitizeSerialNumber(displays[i].SerialNumber)
			}
			sort.Slice(displays, func(i, j int) bool {
				if displays[i].Manufacturer != displays[j].Manufacturer {
					return displays[i].Manufacturer < displays[j].Manufacturer
				}
				if displays[i].Model != displays[j].Model {
					return displays[i].Model < displays[j].Model
				}
				if displays[i].SerialNumber != displays[j].SerialNumber {
					return displays[i].SerialNumber < displays[j].SerialNumber
				}
				if displays[i].IsInternal != displays[j].IsInternal {
					return !displays[i].IsInternal && displays[j].IsInternal
				}
				return displays[i].YearOfMfg < displays[j].YearOfMfg
			})
			p.Displays = displays
		}
		profile = &p
	}

	canonical := canonicalFacts{
		OSName:            facts.OSName,
		OSVersion:         facts.OSVersion,
		OSBuild:           facts.OSBuild,
		Architecture:      facts.Architecture,
		Manufacturer:      facts.Manufacturer,
		Model:             facts.Model,
		SerialNumber:      SanitizeSerialNumber(facts.SerialNumber),
		AgentVersion:      facts.AgentVersion,
		NetworkInterfaces: ifaces,
		HardwareProfile:   profile,
	}
	payload, err := json.Marshal(canonical)
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(payload)
	return hex.EncodeToString(sum[:])
}

func (p *HardwareProfile) isEmpty() bool {
	return p == nil || (p.HardwareUUID == "" && p.CPUModel == "" && p.CPUCores == 0 &&
		p.MemoryBytes == 0 && len(p.MemoryModules) == 0 && len(p.Disks) == 0 && len(p.Displays) == 0)
}

func collectNetworkInterfaces() []EndpointNetworkInterface {
	interfaces, err := net.Interfaces()
	if err != nil {
		return []EndpointNetworkInterface{}
	}
	sort.Slice(interfaces, func(left, right int) bool { return interfaces[left].Name < interfaces[right].Name })
	if len(interfaces) > 64 {
		interfaces = interfaces[:64]
	}
	result := make([]EndpointNetworkInterface, 0, len(interfaces))
	for _, item := range interfaces {
		status := "down"
		if item.Flags&net.FlagUp != 0 {
			status = "up"
		}
		entry := EndpointNetworkInterface{
			Name: item.Name, Kind: networkInterfaceKind(item.Name, item.Flags), Status: status,
			IPv4Addresses: []string{}, IPv6Addresses: []string{},
		}
		if len(item.HardwareAddr) == 6 {
			entry.MACAddress = strings.ToLower(item.HardwareAddr.String())
		}
		addresses, _ := item.Addrs()
		for _, raw := range addresses {
			address, family, ok := parseInterfaceAddress(raw.String())
			if !ok {
				continue
			}
			if family == 4 && len(entry.IPv4Addresses) < 32 {
				entry.IPv4Addresses = append(entry.IPv4Addresses, address)
			}
			if family == 6 && len(entry.IPv6Addresses) < 32 {
				entry.IPv6Addresses = append(entry.IPv6Addresses, address)
			}
		}
		sort.Strings(entry.IPv4Addresses)
		sort.Strings(entry.IPv6Addresses)
		result = append(result, entry)
	}
	return result
}

func inferDeviceType(platform, model string, portable bool) string {
	if platform == "darwin" {
		switch {
		case strings.HasPrefix(model, "MacBook"), portable:
			return "laptop"
		case strings.HasPrefix(model, "iMac"), strings.HasPrefix(model, "Macmini"), strings.HasPrefix(model, "MacPro"), strings.HasPrefix(model, "MacStudio"):
			return "desktop"
		}
	}
	if platform == "android" || platform == "ios" {
		return "mobile"
	}
	return "unknown"
}

func networkInterfaceKind(name string, flags net.Flags) string {
	if flags&net.FlagLoopback != 0 {
		return "loopback"
	}
	lower := strings.ToLower(name)
	// ponytail: interface names are a bounded portability heuristic; replace with OS APIs when policy needs physical-adapter certainty.
	for _, prefix := range []string{"utun", "tun", "tap", "wg", "bridge", "awdl", "llw", "gif", "stf", "anpi", "vnic", "vmnet", "docker", "veth"} {
		if strings.HasPrefix(lower, prefix) {
			return "virtual"
		}
	}
	return "physical"
}

func parseInterfaceAddress(raw string) (string, int, bool) {
	host := raw
	if slash := strings.IndexByte(host, '/'); slash >= 0 {
		host = host[:slash]
	}
	if zone := strings.IndexByte(host, '%'); zone >= 0 {
		host = host[:zone]
	}
	address, err := netip.ParseAddr(host)
	if err != nil {
		return "", 0, false
	}
	if address.Is4() || address.Is4In6() {
		return address.Unmap().String(), 4, true
	}
	return address.String(), 6, true
}

func parseNetworkValue(output, name string) string {
	for _, line := range strings.Split(output, "\n") {
		key, value, found := strings.Cut(line, ":")
		if found && strings.TrimSpace(key) == name {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func parseDNSServers(output string) []string {
	servers := []string{}
	seen := map[string]struct{}{}
	for _, line := range strings.Split(output, "\n") {
		key, value, found := strings.Cut(line, ":")
		if !found || !strings.HasPrefix(strings.TrimSpace(key), "nameserver[") {
			continue
		}
		address, err := netip.ParseAddr(strings.TrimSpace(value))
		if err != nil {
			continue
		}
		server := address.Unmap().String()
		if _, exists := seen[server]; exists {
			continue
		}
		seen[server] = struct{}{}
		servers = append(servers, server)
		if len(servers) == 8 {
			break
		}
	}
	return servers
}
