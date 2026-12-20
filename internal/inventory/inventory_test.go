package inventory

import (
	"net"
	"testing"
	"time"
)

func TestEndpointInventoryClassification(t *testing.T) {
	if got := inferDeviceType("darwin", "MacBookAir15,2", false); got != "laptop" {
		t.Fatalf("MacBook device type = %q", got)
	}
	if got := inferDeviceType("darwin", "Mac16,12", true); got != "laptop" {
		t.Fatalf("battery-backed Mac device type = %q", got)
	}
	if got := networkInterfaceKind("utun4", 0); got != "virtual" {
		t.Fatalf("utun interface kind = %q", got)
	}
	if got := networkInterfaceKind("lo0", net.FlagLoopback); got != "loopback" {
		t.Fatalf("loopback interface kind = %q", got)
	}
	address, family, ok := parseInterfaceAddress("fe80::1%en0/64")
	if !ok || address != "fe80::1" || family != 6 {
		t.Fatalf("parsed interface address = %q, %d, %v", address, family, ok)
	}
	route := "gateway: 10.0.3.254\n  interface: en0\n"
	if got := parseNetworkValue(route, "interface"); got != "en0" {
		t.Fatalf("parsed interface = %q", got)
	}
	dns := parseDNSServers("nameserver[0] : 10.0.0.53\nnameserver[0] : 10.0.0.53\nnameserver[1] : invalid\n")
	if len(dns) != 1 || dns[0] != "10.0.0.53" {
		t.Fatalf("parsed DNS servers = %#v", dns)
	}
}

func TestAdmissionLinkObservationIgnoresLinkLocalAddresses(t *testing.T) {
	address := func(ip string, size, bits int) net.Addr {
		return &net.IPNet{IP: net.ParseIP(ip), Mask: net.CIDRMask(size, bits)}
	}
	local := []net.Addr{address("169.254.42.1", 16, 32), address("fe80::1", 64, 128)}
	if hasRoutableLinkAddress(local) {
		t.Fatal("link-local addresses should not prove a connection")
	}
	if !hasRoutableLinkAddress(append(local, address("fd00::1", 64, 128))) {
		t.Fatal("IPv6-only connectivity must prevent automatic switching")
	}
}

func TestIsDummySerialAndSanitize(t *testing.T) {
	dummies := []string{
		"",
		"   ",
		"0",
		"00000000",
		"00000000-0000-0000-0000-000000000000",
		"FFFFFFFF",
		"ffffffff-ffff-ffff-ffff-ffffffffffff",
		"To be filled by O.E.M.",
		"  TO BE FILLED BY O.E.M. ",
		"Default String",
		"system serial number",
		"Not Specified",
		"NONE",
		"n/a",
		"123456789",
	}
	for _, raw := range dummies {
		if !IsDummySerial(raw) {
			t.Errorf("IsDummySerial(%q) = false, want true", raw)
		}
		if got := SanitizeSerialNumber(raw); got != "" {
			t.Errorf("SanitizeSerialNumber(%q) = %q, want empty", raw, got)
		}
	}

	valid := []struct{ in, want string }{
		{"C02ZX123ABCD", "C02ZX123ABCD"},
		{"  PF4ABCD1  ", "PF4ABCD1"},
		{"00001234", "00001234"},
		{"F1234567", "F1234567"},
	}
	for _, tc := range valid {
		if IsDummySerial(tc.in) {
			t.Errorf("IsDummySerial(%q) = true, want false", tc.in)
		}
		if got := SanitizeSerialNumber(tc.in); got != tc.want {
			t.Errorf("SanitizeSerialNumber(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestComputeFactsFingerprintDeterminismAndVolatility(t *testing.T) {
	base := DeviceFacts{
		OSName:       "macOS",
		OSVersion:    "15.2",
		Architecture: "arm64",
		Manufacturer: "Apple",
		Model:        "Mac14,9",
		SerialNumber: "C02ZX123ABCD",
		AgentVersion: "1.0.0",
		CollectedAt:  time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC),
		NetworkInterfaces: []EndpointNetworkInterface{
			{Name: "en0", Kind: "physical", Status: "up", MACAddress: "aa:bb:cc:dd:ee:01", IPv4Addresses: []string{"10.0.0.5"}, DNSServers: []string{"10.0.0.1"}},
			{Name: "en1", Kind: "physical", Status: "down", MACAddress: "aa:bb:cc:dd:ee:02", IPv4Addresses: []string{}},
		},
		HardwareProfile: &HardwareProfile{
			HardwareUUID: "A1B2C3D4-E5F6-7890-ABCD-EF1234567890",
			CPUModel:     "Apple M2 Pro",
			CPUCores:     12,
			MemoryBytes:  16 << 30,
			Disks: []DiskInfo{
				{Model: "SSD-B", SizeBytes: 1 << 40, SerialNumber: "DSK-B", BusType: "NVMe"},
				{Model: "SSD-A", SizeBytes: 512 << 30, SerialNumber: "DSK-A", BusType: "NVMe"},
			},
			Displays: []DisplayInfo{
				{Manufacturer: "DEL", Model: "U2723QE", SerialNumber: "DISP-1", IsInternal: false, YearOfMfg: 2024},
			},
		},
	}

	fp1 := ComputeFactsFingerprint(base)
	if len(fp1) != 64 {
		t.Fatalf("fingerprint length = %d, want 64 hex chars", len(fp1))
	}

	// Volatile fields (CollectedAt, IPs, DNS, link status) and slice order must not change fingerprint.
	volatile := base
	volatile.CollectedAt = base.CollectedAt.Add(6 * time.Hour)
	volatile.FactsFingerprint = "stale-value"
	volatile.NetworkInterfaces = []EndpointNetworkInterface{
		{Name: "en1", Kind: "physical", Status: "up", MACAddress: "AA:BB:CC:DD:EE:02", IPv4Addresses: []string{"192.168.1.20"}},
		{Name: "en0", Kind: "physical", Status: "down", MACAddress: "aa:bb:cc:dd:ee:01", IPv4Addresses: []string{"172.16.0.8"}, IPv6Addresses: []string{"fd00::9"}, DNSServers: []string{"8.8.8.8"}},
	}
	volatileProfile := *base.HardwareProfile
	volatileProfile.Disks = []DiskInfo{base.HardwareProfile.Disks[1], base.HardwareProfile.Disks[0]}
	volatile.HardwareProfile = &volatileProfile

	if fp2 := ComputeFactsFingerprint(volatile); fp2 != fp1 {
		t.Fatalf("volatile/ordering change mutated fingerprint: %q != %q", fp2, fp1)
	}
	// Verify caller slice was not mutated.
	if base.HardwareProfile.Disks[0].Model != "SSD-B" {
		t.Fatal("ComputeFactsFingerprint mutated caller disk slice")
	}

	// Hardware changes (RAM and Disk) MUST change fingerprint.
	ramChanged := base
	ramProfile := *base.HardwareProfile
	ramProfile.MemoryBytes = 32 << 30
	ramChanged.HardwareProfile = &ramProfile
	if fpRAM := ComputeFactsFingerprint(ramChanged); fpRAM == fp1 {
		t.Fatal("RAM change must change fingerprint")
	}

	diskChanged := base
	diskProfile := *base.HardwareProfile
	diskProfile.Disks = []DiskInfo{{Model: "SSD-A", SizeBytes: 512 << 30, SerialNumber: "DSK-A", BusType: "NVMe"}}
	diskChanged.HardwareProfile = &diskProfile
	if fpDisk := ComputeFactsFingerprint(diskChanged); fpDisk == fp1 {
		t.Fatal("disk change must change fingerprint")
	}
}
