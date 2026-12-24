//go:build windows

package inventory

import (
	"context"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
)

const windowsInventoryScript = `$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$payload = [ordered]@{
  os = Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,BuildNumber
  computerSystemProduct = Get-CimInstance Win32_ComputerSystemProduct | Select-Object Vendor,Name,IdentifyingNumber,UUID
  bios = Get-CimInstance Win32_BIOS | Select-Object Manufacturer,SerialNumber,SMBIOSBIOSVersion
  baseBoard = Get-CimInstance Win32_BaseBoard | Select-Object Manufacturer,Product,SerialNumber
  systemEnclosure = Get-CimInstance Win32_SystemEnclosure | Select-Object ChassisTypes
  processor = Get-CimInstance Win32_Processor | Select-Object Name,NumberOfCores,NumberOfLogicalProcessors
  physicalMemory = Get-CimInstance Win32_PhysicalMemory | Select-Object DeviceLocator,BankLabel,Capacity,Manufacturer,SerialNumber
  diskDrive = Get-CimInstance Win32_DiskDrive | Select-Object Model,Size,SerialNumber,InterfaceType,MediaType
  monitorId = Get-CimInstance -Namespace root\wmi -ClassName WmiMonitorID | Select-Object ManufacturerName,ProductCodeID,SerialNumberID,UserFriendlyName,YearOfManufacture,InstanceName
}
$payload | ConvertTo-Json -Depth 4 -Compress`

func collectPlatformFacts() (string, DeviceFacts) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	sysDir, err := windows.GetSystemDirectory()
	if err != nil || sysDir == "" {
		return "unknown", DeviceFacts{OSName: "windows"}
	}
	ps := filepath.Join(sysDir, "WindowsPowerShell", "v1.0", "powershell.exe")
	cmd := exec.CommandContext(ctx, ps, "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", windowsInventoryScript)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	output, err := cmd.Output()
	if err != nil || len(output) == 0 {
		return "unknown", DeviceFacts{OSName: "windows"}
	}
	deviceType, facts, err := parseWindowsInventoryJSON(output)
	if err != nil {
		return "unknown", DeviceFacts{OSName: "windows"}
	}
	return deviceType, facts
}

func CollectLinkStatus() LinkStatus {
	status := observedNetworkAddress()
	if status.Connected {
		if ssid := observeCurrentOpenWiFiSSID(); ssid != "" {
			status.Medium = "wifi"
			status.OpenWiFiSSID = ssid
		}
	}
	return status
}
