package inventory

import (
	"io"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

func collectLinuxFacts(root string) (string, DeviceFacts) {
	facts := DeviceFacts{
		OSName: "linux",
	}

	if osRelease, err := readBoundedFile(filepath.Join(root, "etc/os-release"), 16<<10); err == nil {
		if name, version := parseLinuxOSRelease(string(osRelease)); name != "" || version != "" {
			facts.OSName = firstNonEmpty(name, "linux")
			facts.OSVersion = version
		}
	}

	dmiRoot := filepath.Join(root, "sys/class/dmi/id")
	facts.Manufacturer = readTrimmedFile(filepath.Join(dmiRoot, "sys_vendor"))
	facts.Model = readTrimmedFile(filepath.Join(dmiRoot, "product_name"))
	facts.SerialNumber = SanitizeSerialNumber(readTrimmedFile(filepath.Join(dmiRoot, "product_serial")))

	deviceType := "unknown"
	if rawChassis := readTrimmedFile(filepath.Join(dmiRoot, "chassis_type")); rawChassis != "" {
		if code, err := strconv.Atoi(rawChassis); err == nil {
			if isPortableChassisType(code) {
				deviceType = "laptop"
			} else if isDesktopChassisType(code) {
				deviceType = "desktop"
			}
		}
	}

	profile := &HardwareProfile{
		HardwareUUID: SanitizeSerialNumber(readTrimmedFile(filepath.Join(dmiRoot, "product_uuid"))),
	}

	if cpuinfo, err := readBoundedFile(filepath.Join(root, "proc/cpuinfo"), 1<<20); err == nil {
		profile.CPUModel, profile.CPUCores = parseLinuxCPUInfo(string(cpuinfo))
	}

	if meminfo, err := readBoundedFile(filepath.Join(root, "proc/meminfo"), 64<<10); err == nil {
		profile.MemoryBytes = parseLinuxMemTotal(string(meminfo))
	}

	matches, _ := filepath.Glob(filepath.Join(root, "sys/class/drm/card*-*/edid"))
	sort.Strings(matches)
	for _, edidPath := range matches {
		data, err := readBoundedFile(edidPath, 512)
		if err != nil || len(data) < 128 {
			continue
		}
		display, ok := parseEDID(data)
		if !ok {
			continue
		}
		connector := strings.ToLower(filepath.Base(filepath.Dir(edidPath)))
		display.IsInternal = isInternalDRMConnector(connector)
		profile.Displays = append(profile.Displays, display)
	}

	if !profile.isEmpty() {
		facts.HardwareProfile = profile
	}
	return deviceType, facts
}

func readBoundedFile(path string, maxBytes int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()
	return io.ReadAll(io.LimitReader(f, maxBytes))
}

func readTrimmedFile(path string) string {
	data, err := readBoundedFile(path, 4096)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}

func parseLinuxOSRelease(content string) (name, version string) {
	for _, line := range strings.Split(content, "\n") {
		key, val, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		val = strings.Trim(strings.TrimSpace(val), `"'`)
		switch strings.TrimSpace(key) {
		case "NAME":
			name = val
		case "VERSION_ID":
			version = val
		}
	}
	return name, version
}

func parseLinuxCPUInfo(content string) (model string, cores int) {
	for _, line := range strings.Split(content, "\n") {
		key, val, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		val = strings.TrimSpace(val)
		switch key {
		case "processor":
			cores++
		case "model name", "Hardware":
			if model == "" && val != "" {
				model = val
			}
		}
	}
	return model, cores
}

func parseLinuxMemTotal(content string) int64 {
	for _, line := range strings.Split(content, "\n") {
		if !strings.HasPrefix(line, "MemTotal:") {
			continue
		}
		fields := strings.Fields(strings.TrimPrefix(line, "MemTotal:"))
		if len(fields) == 0 {
			return 0
		}
		kb, err := strconv.ParseInt(fields[0], 10, 64)
		if err != nil || kb <= 0 {
			return 0
		}
		return kb * 1024
	}
	return 0
}

func isInternalDRMConnector(connector string) bool {
	return strings.Contains(connector, "-edp-") ||
		strings.Contains(connector, "-lvds-") ||
		strings.Contains(connector, "-dsi-")
}
