package inventory

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
)

func buildTestEDID(vendorCode uint16, productCode uint16, numericSerial uint32, year int, name, serial string) []byte {
	edid := make([]byte, 128)
	copy(edid[0:8], edidMagic)
	binary.BigEndian.PutUint16(edid[8:10], vendorCode)
	binary.LittleEndian.PutUint16(edid[10:12], productCode)
	binary.LittleEndian.PutUint32(edid[12:16], numericSerial)
	if year >= 1990 {
		edid[17] = byte(year - 1990)
	}
	writeDesc := func(offset int, tag byte, text string) {
		edid[offset+3] = tag
		padded := []byte(text + "\n            ")
		copy(edid[offset+5:offset+18], padded[:13])
	}
	if name != "" {
		writeDesc(54, 0xfc, name)
	}
	if serial != "" {
		writeDesc(72, 0xff, serial)
	}
	return edid
}

func TestWindowsInventoryParserSingleAndArray(t *testing.T) {
	// Single-object fields (typical PowerShell ConvertTo-Json quirk) + UTF-8 BOM + dummy BIOS SN falling back to CSP.
	singleRaw := append([]byte{0xef, 0xbb, 0xbf}, []byte(`{
		"os": {"Caption": "Microsoft Windows 11 Pro", "Version": "10.0.26100", "BuildNumber": "26100"},
		"computerSystemProduct": {"Vendor": "LENOVO", "Name": "21HM0001US", "IdentifyingNumber": "PF4ABCD1", "UUID": "11111111-2222-3333-4444-555555555555"},
		"bios": {"Manufacturer": "LENOVO", "SerialNumber": "To be filled by O.E.M."},
		"baseBoard": {"Manufacturer": "LENOVO", "Product": "21HM", "SerialNumber": "BOARD-99"},
		"systemEnclosure": {"ChassisTypes": 10},
		"processor": {"Name": "Intel(R) Core(TM) i7-1365U", "NumberOfCores": "10", "NumberOfLogicalProcessors": 12},
		"physicalMemory": {"DeviceLocator": "ChannelA-DIMM0", "Capacity": "17179869184", "Manufacturer": "Samsung", "SerialNumber": "00000000"},
		"diskDrive": {"Model": "SAMSUNG MZVL21T0HCLR", "Size": "1024203640320", "SerialNumber": "S676NX0T123456", "InterfaceType": "NVMe"},
		"monitorId": {
			"ManufacturerName": [68, 69, 76, 0, 0],
			"ProductCodeID": [52, 49, 51, 51, 0],
			"SerialNumberID": [67, 78, 48, 88, 89, 90, 0],
			"UserFriendlyName": [68, 69, 76, 76, 32, 85, 50, 55, 50, 51, 81, 69, 0],
			"YearOfManufacture": 2024
		}
	}`)...)

	deviceType, facts, err := parseWindowsInventoryJSON(singleRaw)
	if err != nil {
		t.Fatalf("parseWindowsInventoryJSON(single) error: %v", err)
	}
	if deviceType != "laptop" {
		t.Fatalf("deviceType = %q, want laptop", deviceType)
	}
	if facts.OSName != "Microsoft Windows 11 Pro" || facts.OSBuild != "26100" {
		t.Fatalf("unexpected OS fields: %+v", facts)
	}
	if facts.SerialNumber != "PF4ABCD1" {
		t.Fatalf("SerialNumber = %q, want fallback PF4ABCD1", facts.SerialNumber)
	}
	if facts.HardwareProfile == nil {
		t.Fatal("expected HardwareProfile")
	}
	hp := facts.HardwareProfile
	if hp.HardwareUUID != "11111111-2222-3333-4444-555555555555" {
		t.Fatalf("HardwareUUID = %q", hp.HardwareUUID)
	}
	if hp.CPUCores != 10 || hp.MemoryBytes != 17179869184 {
		t.Fatalf("unexpected CPU/memory: cores=%d mem=%d", hp.CPUCores, hp.MemoryBytes)
	}
	if len(hp.MemoryModules) != 1 || hp.MemoryModules[0].SerialNumber != "" {
		t.Fatalf("expected dummy RAM serial sanitized, got %+v", hp.MemoryModules)
	}
	if len(hp.Disks) != 1 || hp.Disks[0].SerialNumber != "S676NX0T123456" || hp.Disks[0].BusType != "NVMe" {
		t.Fatalf("unexpected disks: %+v", hp.Disks)
	}
	if len(hp.Displays) != 1 || hp.Displays[0].Manufacturer != "DEL" || hp.Displays[0].Model != "DELL U2723QE" || hp.Displays[0].SerialNumber != "CN0XYZ" || hp.Displays[0].YearOfMfg != 2024 {
		t.Fatalf("unexpected displays: %+v", hp.Displays)
	}

	// Array fields + desktop chassis + all-dummy serials.
	arrayRaw := []byte(`{
		"computerSystemProduct": [{"Vendor": "ASUS", "Name": "ProArt", "IdentifyingNumber": "Default string", "UUID": "00000000-0000-0000-0000-000000000000"}],
		"bios": [{"Manufacturer": "AMI", "SerialNumber": "FFFFFFFF"}],
		"baseBoard": [{"Manufacturer": "ASUSTeK", "Product": "Z790", "SerialNumber": "123456789"}],
		"systemEnclosure": [{"ChassisTypes": [3]}],
		"processor": [{"Name": "CPU A", "NumberOfCores": 8}, {"Name": "CPU B", "NumberOfCores": 8}],
		"physicalMemory": [
			{"DeviceLocator": "DIMM1", "Capacity": 17179869184, "Manufacturer": "Crucial", "SerialNumber": "AAA1"},
			{"DeviceLocator": "DIMM2", "Capacity": 17179869184, "Manufacturer": "Crucial", "SerialNumber": "AAA2"}
		],
		"diskDrive": [
			{"Model": "Disk 1", "Size": 500000000000, "SerialNumber": "SN1", "InterfaceType": "SCSI"},
			{"Model": "Disk 2", "Size": 1000000000000, "SerialNumber": "SN2", "InterfaceType": "IDE"}
		],
		"monitorId": [
			{"ManufacturerName": [76, 71, 68, 0], "SerialNumberID": [48, 48, 48, 48, 48, 48, 48, 48, 0], "UserFriendlyName": [76, 71, 32, 52, 75, 0], "YearOfManufacture": 2023}
		]
	}`)
	deviceType, facts, err = parseWindowsInventoryJSON(arrayRaw)
	if err != nil {
		t.Fatalf("parseWindowsInventoryJSON(array) error: %v", err)
	}
	if deviceType != "desktop" {
		t.Fatalf("deviceType = %q, want desktop", deviceType)
	}
	if facts.SerialNumber != "" || facts.HardwareProfile.HardwareUUID != "" {
		t.Fatalf("expected dummy serial/uuid cleared, got serial=%q uuid=%q", facts.SerialNumber, facts.HardwareProfile.HardwareUUID)
	}
	if facts.HardwareProfile.CPUCores != 16 || facts.HardwareProfile.MemoryBytes != 34359738368 {
		t.Fatalf("unexpected aggregated CPU/mem: %+v", facts.HardwareProfile)
	}
	if len(facts.HardwareProfile.Disks) != 2 || len(facts.HardwareProfile.MemoryModules) != 2 {
		t.Fatalf("expected 2 disks and 2 memory modules: %+v", facts.HardwareProfile)
	}
	if len(facts.HardwareProfile.Displays) != 1 || facts.HardwareProfile.Displays[0].SerialNumber != "" {
		t.Fatalf("expected monitor dummy serial cleared: %+v", facts.HardwareProfile.Displays)
	}
}

func TestDarwinParsers(t *testing.T) {
	ioreg := `
	  "IOPlatformSerialNumber" = "C02ZX123ABCD"
	  "IOPlatformUUID" = "A1B2C3D4-E5F6-7890-ABCD-EF1234567890"
	`
	if got := parseIOPlatformSerial(ioreg); got != "C02ZX123ABCD" {
		t.Fatalf("parseIOPlatformSerial = %q", got)
	}
	if got := parseIOPlatformUUID(ioreg); got != "A1B2C3D4-E5F6-7890-ABCD-EF1234567890" {
		t.Fatalf("parseIOPlatformUUID = %q", got)
	}

	nvme := []byte(`{
		"SPNVMeDataType": [{
			"_items": [{
				"_name": "APPLE SSD AP0512Z",
				"device_model": "APPLE SSD AP0512Z",
				"device_serial": "0ba01f1181b43c29",
				"size_in_bytes": 500277792768
			}]
		}]
	}`)
	disks := parseDarwinNVMeJSON(nvme)
	if len(disks) != 1 || disks[0].BusType != "NVMe" || disks[0].SizeBytes != 500277792768 || disks[0].SerialNumber != "0ba01f1181b43c29" {
		t.Fatalf("unexpected darwin disks: %+v", disks)
	}

	displaysJSON := []byte(`{
		"SPDisplaysDataType": [{
			"spdisplays_ndrvs": [
				{
					"_name": "LG ULTRAGEAR+",
					"_spdisplays_display-vendor-id": "1e6d",
					"_spdisplays_display-product-id": "5cb4",
					"_spdisplays_display-serial-number": "6c531",
					"_spdisplays_display-year": "2025"
				},
				{
					"_name": "Color LCD",
					"_spdisplays_display-vendor-id": "610",
					"_spdisplays_display-product-id": "a050",
					"_spdisplays_display-serial-number": "00000000",
					"spdisplays_connection_type": "spdisplays_internal"
				},
				{
					"_name": "LG ULTRAGEAR+",
					"_spdisplays_display-vendor-id": "1e6d",
					"_spdisplays_display-product-id": "5cb4",
					"_spdisplays_display-serial-number": "6c531",
					"_spdisplays_display-year": "2025"
				}
			]
		}]
	}`)
	displays := parseDarwinDisplaysJSON(displaysJSON)
	if len(displays) != 2 {
		t.Fatalf("expected 2 deduped displays, got %+v", displays)
	}
	if displays[0].Manufacturer != "GSM" || displays[0].IsInternal || displays[0].YearOfMfg != 2025 || displays[0].SerialNumber != "6c531" {
		t.Fatalf("unexpected external display: %+v", displays[0])
	}
	if displays[1].Manufacturer != "APP" || !displays[1].IsInternal || displays[1].SerialNumber != "" {
		t.Fatalf("unexpected internal display: %+v", displays[1])
	}
}

func TestCollectLinuxFactsTempDir(t *testing.T) {
	root := t.TempDir()
	mustWrite := func(rel string, content []byte, mode os.FileMode) {
		t.Helper()
		full := filepath.Join(root, rel)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, content, mode); err != nil {
			t.Fatal(err)
		}
	}

	mustWrite("etc/os-release", []byte("NAME=\"Ubuntu\"\nVERSION_ID=\"24.04\"\n"), 0o644)
	mustWrite("sys/class/dmi/id/sys_vendor", []byte("Dell Inc.\n"), 0o644)
	mustWrite("sys/class/dmi/id/product_name", []byte("Latitude 7440\n"), 0o644)
	mustWrite("sys/class/dmi/id/product_serial", []byte("DL998877\n"), 0o644)
	mustWrite("sys/class/dmi/id/product_uuid", []byte("4C4C4544-0044-4C10-8039-B7C04F383733\n"), 0o644)
	mustWrite("sys/class/dmi/id/chassis_type", []byte("10\n"), 0o644)
	mustWrite("proc/cpuinfo", []byte("processor\t: 0\nmodel name\t: Intel Core i7\n\nprocessor\t: 1\nmodel name\t: Intel Core i7\n"), 0o644)
	mustWrite("proc/meminfo", []byte("MemTotal:       16384000 kB\nMemFree:         8192000 kB\n"), 0o644)

	// External DP monitor (DEL = 0x10ac) and internal eDP panel (APP = 0x0610)
	mustWrite("sys/class/drm/card0-DP-2/edid", buildTestEDID(0x10ac, 0x4133, 0, 2024, "DELL U2723QE", "CN0123456"), 0o644)
	mustWrite("sys/class/drm/card0-eDP-1/edid", buildTestEDID(0x0610, 0x9999, 1234567, 2023, "Built-in LCD", ""), 0o644)

	deviceType, facts := collectLinuxFacts(root)
	if deviceType != "laptop" {
		t.Fatalf("deviceType = %q, want laptop", deviceType)
	}
	if facts.OSName != "Ubuntu" || facts.OSVersion != "24.04" {
		t.Fatalf("unexpected OS: %q %q", facts.OSName, facts.OSVersion)
	}
	if facts.Manufacturer != "Dell Inc." || facts.Model != "Latitude 7440" || facts.SerialNumber != "DL998877" {
		t.Fatalf("unexpected DMI facts: %+v", facts)
	}
	if facts.HardwareProfile == nil {
		t.Fatal("expected HardwareProfile")
	}
	hp := facts.HardwareProfile
	if hp.CPUModel != "Intel Core i7" || hp.CPUCores != 2 || hp.MemoryBytes != 16384000*1024 {
		t.Fatalf("unexpected cpu/mem: %+v", hp)
	}
	if hp.HardwareUUID != "4C4C4544-0044-4C10-8039-B7C04F383733" {
		t.Fatalf("unexpected HardwareUUID: %q", hp.HardwareUUID)
	}
	if len(hp.Displays) != 2 {
		t.Fatalf("expected 2 displays, got %+v", hp.Displays)
	}
	if hp.Displays[0].Manufacturer != "DEL" || hp.Displays[0].Model != "DELL U2723QE" || hp.Displays[0].SerialNumber != "CN0123456" || hp.Displays[0].IsInternal || hp.Displays[0].YearOfMfg != 2024 {
		t.Fatalf("unexpected DP display: %+v", hp.Displays[0])
	}
	if hp.Displays[1].Manufacturer != "APP" || hp.Displays[1].Model != "Built-in LCD" || hp.Displays[1].SerialNumber != "1234567" || !hp.Displays[1].IsInternal || hp.Displays[1].YearOfMfg != 2023 {
		t.Fatalf("unexpected eDP display: %+v", hp.Displays[1])
	}

	// Missing product_serial / dummy product_uuid degrade gracefully.
	emptyRoot := t.TempDir()
	full := filepath.Join(emptyRoot, "sys/class/dmi/id/product_uuid")
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(full, []byte("To be filled by O.E.M.\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	deviceType, facts = collectLinuxFacts(emptyRoot)
	if deviceType != "unknown" || facts.OSName != "linux" || facts.SerialNumber != "" || facts.HardwareProfile != nil {
		t.Fatalf("expected graceful empty degradation, got type=%q facts=%+v", deviceType, facts)
	}
}

func TestParseEDIDRejectsInvalid(t *testing.T) {
	if _, ok := parseEDID([]byte{1, 2, 3}); ok {
		t.Fatal("short buffer should fail")
	}
	bad := make([]byte, 128)
	if _, ok := parseEDID(bad); ok {
		t.Fatal("bad magic should fail")
	}
}
