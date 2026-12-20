package inventory

import (
	"encoding/json"
	"strconv"
	"strings"
)

func parseIOPlatformProperty(output, key string) string {
	for _, line := range strings.Split(output, "\n") {
		if !strings.Contains(line, key) {
			continue
		}
		_, value, found := strings.Cut(line, "=")
		if found {
			return strings.Trim(strings.TrimSpace(value), `"`)
		}
	}
	return ""
}

func parseIOPlatformSerial(output string) string {
	return SanitizeSerialNumber(parseIOPlatformProperty(output, "IOPlatformSerialNumber"))
}

func parseIOPlatformUUID(output string) string {
	return SanitizeSerialNumber(parseIOPlatformProperty(output, "IOPlatformUUID"))
}

func parsePositiveInt(raw string) int {
	v, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || v <= 0 {
		return 0
	}
	return v
}

func parsePositiveInt64(raw string) int64 {
	v, err := strconv.ParseInt(strings.TrimSpace(raw), 10, 64)
	if err != nil || v <= 0 {
		return 0
	}
	return v
}

type darwinNVMeData struct {
	Items []darwinNVMeController `json:"SPNVMeDataType"`
}

type darwinNVMeController struct {
	Items []darwinNVMeDrive `json:"_items"`
}

type darwinNVMeDrive struct {
	Name         string `json:"_name"`
	DeviceModel  string `json:"device_model"`
	DeviceSerial string `json:"device_serial"`
	SizeInBytes  int64  `json:"size_in_bytes"`
}

func parseDarwinNVMeJSON(raw []byte) []DiskInfo {
	if len(raw) == 0 {
		return nil
	}
	var payload darwinNVMeData
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil
	}
	var disks []DiskInfo
	for _, controller := range payload.Items {
		for _, item := range controller.Items {
			model := firstNonEmpty(strings.TrimSpace(item.DeviceModel), strings.TrimSpace(item.Name))
			serial := SanitizeSerialNumber(item.DeviceSerial)
			if model == "" && serial == "" && item.SizeInBytes <= 0 {
				continue
			}
			disks = append(disks, DiskInfo{
				Model:        model,
				SizeBytes:    item.SizeInBytes,
				SerialNumber: serial,
				BusType:      "NVMe",
			})
		}
	}
	return disks
}

type darwinDisplaysData struct {
	Items []darwinGPUEntry `json:"SPDisplaysDataType"`
}

type darwinGPUEntry struct {
	Drives []darwinDisplayEntry `json:"spdisplays_ndrvs"`
}

type darwinDisplayEntry struct {
	Name           string `json:"_name"`
	VendorID       string `json:"_spdisplays_display-vendor-id"`
	ProductID      string `json:"_spdisplays_display-product-id"`
	SerialNumber   string `json:"_spdisplays_display-serial-number"`
	Year           string `json:"_spdisplays_display-year"`
	ConnectionType string `json:"spdisplays_connection_type"`
}

func parseDarwinDisplaysJSON(raw []byte) []DisplayInfo {
	if len(raw) == 0 {
		return nil
	}
	var payload darwinDisplaysData
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil
	}
	var displays []DisplayInfo
	seen := map[string]struct{}{}
	for _, gpu := range payload.Items {
		for _, drv := range gpu.Drives {
			manufacturer := decodeDarwinVendorID(drv.VendorID)
			model := firstNonEmpty(strings.TrimSpace(drv.Name), strings.ToUpper(strings.TrimSpace(drv.ProductID)))
			serial := SanitizeSerialNumber(drv.SerialNumber)
			year := parsePositiveInt(drv.Year)
			if year < 1990 {
				year = 0
			}
			isInternal := drv.ConnectionType == "spdisplays_internal"
			if manufacturer == "" && model == "" && serial == "" {
				continue
			}
			key := manufacturer + "|" + model + "|" + serial
			if _, dup := seen[key]; dup {
				continue
			}
			seen[key] = struct{}{}
			displays = append(displays, DisplayInfo{
				Manufacturer: manufacturer,
				Model:        model,
				SerialNumber: serial,
				IsInternal:   isInternal,
				YearOfMfg:    year,
			})
		}
	}
	return displays
}

func decodeDarwinVendorID(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	code, err := strconv.ParseUint(trimmed, 16, 16)
	if err != nil {
		return ""
	}
	if pnp := decodePNPManufacturer(uint16(code)); pnp != "" {
		return pnp
	}
	return strings.ToUpper(trimmed)
}
