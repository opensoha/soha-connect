package inventory

import (
	"bytes"
	"encoding/json"
	"strconv"
	"strings"
	"unicode/utf16"
)

type windowsInventoryPayload struct {
	OS                    oneOrMany[windowsOS]                    `json:"os"`
	ComputerSystemProduct oneOrMany[windowsComputerSystemProduct] `json:"computerSystemProduct"`
	BIOS                  oneOrMany[windowsBIOS]                  `json:"bios"`
	BaseBoard             oneOrMany[windowsBaseBoard]             `json:"baseBoard"`
	SystemEnclosure       oneOrMany[windowsSystemEnclosure]       `json:"systemEnclosure"`
	Processor             oneOrMany[windowsProcessor]             `json:"processor"`
	PhysicalMemory        oneOrMany[windowsPhysicalMemory]        `json:"physicalMemory"`
	DiskDrive             oneOrMany[windowsDiskDrive]             `json:"diskDrive"`
	MonitorID             oneOrMany[windowsMonitorID]             `json:"monitorId"`
}

type windowsOS struct {
	Caption     string `json:"Caption"`
	Version     string `json:"Version"`
	BuildNumber string `json:"BuildNumber"`
}

type windowsComputerSystemProduct struct {
	Vendor            string `json:"Vendor"`
	Name              string `json:"Name"`
	IdentifyingNumber string `json:"IdentifyingNumber"`
	UUID              string `json:"UUID"`
}

type windowsBIOS struct {
	Manufacturer      string `json:"Manufacturer"`
	SerialNumber      string `json:"SerialNumber"`
	SMBIOSBIOSVersion string `json:"SMBIOSBIOSVersion"`
}

type windowsBaseBoard struct {
	Manufacturer string `json:"Manufacturer"`
	Product      string `json:"Product"`
	SerialNumber string `json:"SerialNumber"`
}

type windowsSystemEnclosure struct {
	ChassisTypes flexIntSlice `json:"ChassisTypes"`
}

type windowsProcessor struct {
	Name                      string  `json:"Name"`
	NumberOfCores             flexInt `json:"NumberOfCores"`
	NumberOfLogicalProcessors flexInt `json:"NumberOfLogicalProcessors"`
}

type windowsPhysicalMemory struct {
	DeviceLocator string    `json:"DeviceLocator"`
	BankLabel     string    `json:"BankLabel"`
	Capacity      flexInt64 `json:"Capacity"`
	Manufacturer  string    `json:"Manufacturer"`
	SerialNumber  string    `json:"SerialNumber"`
}

type windowsDiskDrive struct {
	Model         string    `json:"Model"`
	Size          flexInt64 `json:"Size"`
	SerialNumber  string    `json:"SerialNumber"`
	InterfaceType string    `json:"InterfaceType"`
	MediaType     string    `json:"MediaType"`
}

type windowsMonitorID struct {
	ManufacturerName  []uint16 `json:"ManufacturerName"`
	ProductCodeID     []uint16 `json:"ProductCodeID"`
	SerialNumberID    []uint16 `json:"SerialNumberID"`
	UserFriendlyName  []uint16 `json:"UserFriendlyName"`
	YearOfManufacture flexInt  `json:"YearOfManufacture"`
	InstanceName      string   `json:"InstanceName"`
}

// oneOrMany decodes PowerShell ConvertTo-Json fields that serialize as either
// a single JSON object, an array of objects, or null.
type oneOrMany[T any] []T

func (o *oneOrMany[T]) UnmarshalJSON(data []byte) error {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		*o = nil
		return nil
	}
	if trimmed[0] == '[' {
		var slice []T
		if err := json.Unmarshal(trimmed, &slice); err != nil {
			return err
		}
		*o = slice
		return nil
	}
	var single T
	if err := json.Unmarshal(trimmed, &single); err != nil {
		return err
	}
	*o = []T{single}
	return nil
}

type flexInt int

func (f *flexInt) UnmarshalJSON(data []byte) error {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		*f = 0
		return nil
	}
	if trimmed[0] == '"' {
		var s string
		if err := json.Unmarshal(trimmed, &s); err != nil {
			return err
		}
		s = strings.TrimSpace(s)
		if s == "" {
			*f = 0
			return nil
		}
		v, err := strconv.Atoi(s)
		if err != nil {
			*f = 0
			return nil
		}
		*f = flexInt(v)
		return nil
	}
	var v int
	if err := json.Unmarshal(trimmed, &v); err != nil {
		return err
	}
	*f = flexInt(v)
	return nil
}

type flexInt64 int64

func (f *flexInt64) UnmarshalJSON(data []byte) error {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		*f = 0
		return nil
	}
	if trimmed[0] == '"' {
		var s string
		if err := json.Unmarshal(trimmed, &s); err != nil {
			return err
		}
		s = strings.TrimSpace(s)
		if s == "" {
			*f = 0
			return nil
		}
		v, err := strconv.ParseInt(s, 10, 64)
		if err != nil {
			*f = 0
			return nil
		}
		*f = flexInt64(v)
		return nil
	}
	var v int64
	if err := json.Unmarshal(trimmed, &v); err != nil {
		return err
	}
	*f = flexInt64(v)
	return nil
}

type flexIntSlice []int

func (f *flexIntSlice) UnmarshalJSON(data []byte) error {
	trimmed := bytes.TrimSpace(data)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		*f = nil
		return nil
	}
	if trimmed[0] == '[' {
		var raw []flexInt
		if err := json.Unmarshal(trimmed, &raw); err != nil {
			return err
		}
		out := make([]int, len(raw))
		for i, v := range raw {
			out[i] = int(v)
		}
		*f = out
		return nil
	}
	var single flexInt
	if err := json.Unmarshal(trimmed, &single); err != nil {
		return err
	}
	*f = []int{int(single)}
	return nil
}

func decodeUint16String(codes []uint16) string {
	end := len(codes)
	for i, c := range codes {
		if c == 0 {
			end = i
			break
		}
	}
	if end == 0 {
		return ""
	}
	return strings.TrimSpace(string(utf16.Decode(codes[:end])))
}

func parseWindowsInventoryJSON(raw []byte) (string, DeviceFacts, error) {
	cleaned := bytes.TrimPrefix(bytes.TrimSpace(raw), []byte{0xef, 0xbb, 0xbf})
	var payload windowsInventoryPayload
	if err := json.Unmarshal(cleaned, &payload); err != nil {
		return "unknown", DeviceFacts{OSName: "windows"}, err
	}

	facts := DeviceFacts{
		OSName: "windows",
	}
	if len(payload.OS) > 0 {
		osInfo := payload.OS[0]
		if v := strings.TrimSpace(osInfo.Caption); v != "" {
			facts.OSName = v
		}
		facts.OSVersion = strings.TrimSpace(osInfo.Version)
		facts.OSBuild = strings.TrimSpace(osInfo.BuildNumber)
	}

	var csp windowsComputerSystemProduct
	if len(payload.ComputerSystemProduct) > 0 {
		csp = payload.ComputerSystemProduct[0]
	}
	var bios windowsBIOS
	if len(payload.BIOS) > 0 {
		bios = payload.BIOS[0]
	}
	var board windowsBaseBoard
	if len(payload.BaseBoard) > 0 {
		board = payload.BaseBoard[0]
	}

	facts.Manufacturer = firstNonEmpty(
		strings.TrimSpace(csp.Vendor),
		strings.TrimSpace(bios.Manufacturer),
		strings.TrimSpace(board.Manufacturer),
	)
	facts.Model = firstNonEmpty(
		strings.TrimSpace(csp.Name),
		strings.TrimSpace(board.Product),
	)
	facts.SerialNumber = firstNonEmpty(
		SanitizeSerialNumber(bios.SerialNumber),
		SanitizeSerialNumber(csp.IdentifyingNumber),
		SanitizeSerialNumber(board.SerialNumber),
	)

	deviceType := "unknown"
	var sawChassis bool
	var portable bool
	var desktop bool
	for _, enc := range payload.SystemEnclosure {
		for _, code := range enc.ChassisTypes {
			sawChassis = true
			if isPortableChassisType(code) {
				portable = true
			} else if isDesktopChassisType(code) {
				desktop = true
			}
		}
	}
	if portable {
		deviceType = "laptop"
	} else if desktop || sawChassis {
		deviceType = "desktop"
	}

	profile := &HardwareProfile{
		HardwareUUID: SanitizeSerialNumber(csp.UUID),
	}

	for _, proc := range payload.Processor {
		if profile.CPUModel == "" {
			profile.CPUModel = strings.TrimSpace(proc.Name)
		}
		if proc.NumberOfCores > 0 {
			profile.CPUCores += int(proc.NumberOfCores)
		} else if proc.NumberOfLogicalProcessors > 0 {
			profile.CPUCores += int(proc.NumberOfLogicalProcessors)
		}
	}

	for _, mem := range payload.PhysicalMemory {
		size := int64(mem.Capacity)
		if size <= 0 {
			continue
		}
		profile.MemoryBytes += size
		profile.MemoryModules = append(profile.MemoryModules, MemoryModule{
			Slot:         firstNonEmpty(strings.TrimSpace(mem.DeviceLocator), strings.TrimSpace(mem.BankLabel)),
			SizeBytes:    size,
			Manufacturer: strings.TrimSpace(mem.Manufacturer),
			SerialNumber: SanitizeSerialNumber(mem.SerialNumber),
		})
	}

	for _, disk := range payload.DiskDrive {
		model := strings.TrimSpace(disk.Model)
		serial := SanitizeSerialNumber(disk.SerialNumber)
		size := int64(disk.Size)
		if model == "" && serial == "" && size <= 0 {
			continue
		}
		profile.Disks = append(profile.Disks, DiskInfo{
			Model:        model,
			SizeBytes:    size,
			SerialNumber: serial,
			BusType:      strings.TrimSpace(disk.InterfaceType),
		})
	}

	for _, mon := range payload.MonitorID {
		manufacturer := decodeUint16String(mon.ManufacturerName)
		model := firstNonEmpty(
			decodeUint16String(mon.UserFriendlyName),
			decodeUint16String(mon.ProductCodeID),
		)
		serial := SanitizeSerialNumber(decodeUint16String(mon.SerialNumberID))
		year := int(mon.YearOfManufacture)
		if year < 1990 {
			year = 0
		}
		if manufacturer == "" && model == "" && serial == "" {
			continue
		}
		profile.Displays = append(profile.Displays, DisplayInfo{
			Manufacturer: manufacturer,
			Model:        model,
			SerialNumber: serial,
			IsInternal:   false, // WmiMonitorID does not reliably distinguish internal panels.
			YearOfMfg:    year,
		})
	}

	if !profile.isEmpty() {
		facts.HardwareProfile = profile
	}
	return deviceType, facts, nil
}
