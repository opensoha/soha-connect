//go:build !server

package main

import (
	"context"

	"github.com/opensoha/soha-connect/internal/cleanup"
	"golang.org/x/sys/windows/registry"
)

const softwareUninstallRegistryPath = `SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall`

func discoverInstalledSoftware(ctx context.Context) installedSoftwareVersions {
	inventory := make(installedSoftwareVersions)
	for _, scope := range []registry.Key{registry.LOCAL_MACHINE, registry.CURRENT_USER} {
		for _, view := range []uint32{registry.WOW64_64KEY, registry.WOW64_32KEY} {
			collectWindowsInstalledSoftware(ctx, inventory, scope, view)
			if ctx.Err() != nil {
				return nil
			}
		}
	}
	return inventory
}

func collectWindowsInstalledSoftware(ctx context.Context, inventory installedSoftwareVersions, scope registry.Key, view uint32) {
	records, err := registry.OpenKey(scope, softwareUninstallRegistryPath, registry.ENUMERATE_SUB_KEYS|view)
	if err != nil {
		return
	}
	defer cleanup.Close(records)
	names, err := records.ReadSubKeyNames(-1)
	if err != nil {
		return
	}
	for _, name := range names {
		if ctx.Err() != nil {
			return
		}
		entry, err := registry.OpenKey(records, name, registry.QUERY_VALUE|view)
		if err != nil {
			continue
		}
		displayName, _, nameErr := entry.GetStringValue("DisplayName")
		publisher, _, publisherErr := entry.GetStringValue("Publisher")
		version, _, versionErr := entry.GetStringValue("DisplayVersion")
		cleanup.Close(entry)
		if nameErr == nil && publisherErr == nil && versionErr == nil {
			inventory.record(windowsInstalledSoftwareKey(displayName, publisher), version)
		}
	}
}
