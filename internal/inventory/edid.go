package inventory

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"strings"
)

var edidMagic = []byte{0x00, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x00}

// decodePNPManufacturer converts a 16-bit big-endian EDID/PNP vendor ID into a
// 3-letter ASCII manufacturer code (e.g. 0x1e6d -> "GSM", 0x0610 -> "APP").
func decodePNPManufacturer(code uint16) string {
	b1 := byte((code>>10)&0x1f) + 'A' - 1
	b2 := byte((code>>5)&0x1f) + 'A' - 1
	b3 := byte(code&0x1f) + 'A' - 1
	if b1 < 'A' || b1 > 'Z' || b2 < 'A' || b2 > 'Z' || b3 < 'A' || b3 > 'Z' {
		return ""
	}
	return string([]byte{b1, b2, b3})
}

// parseEDID parses a minimal 128-byte EDID base block for manufacturer, model,
// serial number, and manufacturing year.
func parseEDID(raw []byte) (DisplayInfo, bool) {
	if len(raw) < 128 || !bytes.Equal(raw[:8], edidMagic) {
		return DisplayInfo{}, false
	}

	var info DisplayInfo
	vendorCode := binary.BigEndian.Uint16(raw[8:10])
	info.Manufacturer = decodePNPManufacturer(vendorCode)

	productCode := binary.LittleEndian.Uint16(raw[10:12])
	numericSerial := binary.LittleEndian.Uint32(raw[12:16])

	if yearOffset := int(raw[17]); yearOffset > 0 {
		info.YearOfMfg = 1990 + yearOffset
	}

	for _, offset := range []int{54, 72, 90, 108} {
		desc := raw[offset : offset+18]
		if desc[0] != 0 || desc[1] != 0 || desc[2] != 0 {
			continue
		}
		switch desc[3] {
		case 0xfc: // Monitor name descriptor
			if name := cleanEDIDText(desc[5:18]); name != "" {
				info.Model = name
			}
		case 0xff: // Monitor serial number descriptor
			if serial := SanitizeSerialNumber(cleanEDIDText(desc[5:18])); serial != "" {
				info.SerialNumber = serial
			}
		}
	}

	if info.Model == "" && productCode != 0 {
		info.Model = fmt.Sprintf("%04X", productCode)
	}
	if info.SerialNumber == "" && numericSerial != 0 {
		info.SerialNumber = SanitizeSerialNumber(fmt.Sprintf("%d", numericSerial))
	}

	if info.Manufacturer == "" && info.Model == "" && info.SerialNumber == "" {
		return DisplayInfo{}, false
	}
	return info, true
}

func cleanEDIDText(raw []byte) string {
	var b strings.Builder
	for _, c := range raw {
		if c == 0x00 || c == '\n' || c == '\r' {
			break
		}
		if c >= 0x20 && c <= 0x7e {
			b.WriteByte(c)
		}
	}
	return strings.TrimSpace(b.String())
}

// isPortableChassisType reports whether an SMBIOS chassis type code indicates
// a laptop, notebook, convertible, or tablet form factor.
func isPortableChassisType(chassisType int) bool {
	switch chassisType {
	case 8, 9, 10, 14, 30, 31, 32:
		return true
	default:
		return false
	}
}

func isDesktopChassisType(chassisType int) bool {
	switch chassisType {
	case 3, 4, 5, 6, 7, 13, 15, 16:
		return true
	default:
		return false
	}
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}
