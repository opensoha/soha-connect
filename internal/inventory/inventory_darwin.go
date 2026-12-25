//go:build darwin

package inventory

import (
	"context"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

func collectPlatformFacts() (string, DeviceFacts) {
	model := systemValue("/usr/sbin/sysctl", "-n", "hw.model")
	ioPlatform := systemValue("/usr/sbin/ioreg", "-rd1", "-c", "IOPlatformExpertDevice")

	profile := &HardwareProfile{
		HardwareUUID: parseIOPlatformUUID(ioPlatform),
		CPUModel:     systemValue("/usr/sbin/sysctl", "-n", "machdep.cpu.brand_string"),
		CPUCores:     parsePositiveInt(systemValue("/usr/sbin/sysctl", "-n", "hw.ncpu")),
		MemoryBytes:  parsePositiveInt64(systemValue("/usr/sbin/sysctl", "-n", "hw.memsize")),
		Disks:        parseDarwinNVMeJSON(systemOutput("/usr/sbin/system_profiler", 3*time.Second, "SPNVMeDataType", "-json")),
		Displays:     parseDarwinDisplaysJSON(systemOutput("/usr/sbin/system_profiler", 3*time.Second, "SPDisplaysDataType", "-json")),
	}
	var hwProfile *HardwareProfile
	if !profile.isEmpty() {
		hwProfile = profile
	}

	return inferDeviceType("darwin", model, hasInternalBattery()), DeviceFacts{
		OSName:          firstNonEmpty(systemValue("/usr/bin/sw_vers", "-productName"), "macOS"),
		OSVersion:       systemValue("/usr/bin/sw_vers", "-productVersion"),
		OSBuild:         systemValue("/usr/bin/sw_vers", "-buildVersion"),
		Manufacturer:    "Apple",
		Model:           model,
		SerialNumber:    parseIOPlatformSerial(ioPlatform),
		HardwareProfile: hwProfile,
	}
}

func CollectLinkStatus() LinkStatus {
	route := systemValue("/sbin/route", "-n", "get", "default")
	interfaceName := parseNetworkValue(route, "interface")
	status := LinkStatus{
		InterfaceName: interfaceName,
		Gateway:       parseNetworkValue(route, "gateway"),
		DNSServers:    parseDNSServers(systemValue("/usr/sbin/scutil", "--dns")),
	}
	for _, item := range collectNetworkInterfaces() {
		if item.Name == interfaceName && len(item.IPv4Addresses) > 0 {
			status.IPAddress = item.IPv4Addresses[0]
			break
		}
	}
	if interfaceName == "" || status.IPAddress == "" {
		return observedNetworkAddress()
	}
	status.Known = true
	status.Connected = true
	status.Medium = "wired"
	if strings.Contains(systemValue("/usr/sbin/ipconfig", "getsummary", interfaceName), "InterfaceType : WiFi") {
		status.Medium = "wifi"
		status.OpenWiFiSSID = observeOpenWiFiSSID(interfaceName)
	}
	return status
}

func hasInternalBattery() bool {
	return strings.Contains(systemValue("/usr/sbin/ioreg", "-r", "-c", "AppleSmartBattery", "-d", "1"), "AppleSmartBattery")
}

func parsePositiveInt64(raw string) int64 {
	v, err := strconv.ParseInt(strings.TrimSpace(raw), 10, 64)
	if err != nil || v <= 0 {
		return 0
	}
	return v
}

func systemValue(path string, arguments ...string) string {
	return strings.TrimSpace(string(systemOutput(path, 2*time.Second, arguments...)))
}

func systemOutput(path string, timeout time.Duration, arguments ...string) []byte {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	output, err := exec.CommandContext(ctx, path, arguments...).Output()
	if err != nil {
		return nil
	}
	return output
}
