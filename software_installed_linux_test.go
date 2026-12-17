//go:build !server && !android

package main

import (
	"strings"
	"testing"
)

func TestReadDebianInstalledSoftwareReportsOnlyInstalledCompatiblePackages(t *testing.T) {
	const records = `Package: installed-tool
Status: hold ok installed
Architecture: amd64
Version: 2.10.0

Package: main-document
Status: install ok installed
Architecture: all
Version: 1:2.0-3

Package: foreign-tool
Status: install ok installed
Architecture: arm64
Version: 3.0.0

Package: removed-tool
Status: deinstall ok config-files
Architecture: amd64
Version: 1.0.0`
	inventory := readDebianInstalledSoftware(t.Context(), strings.NewReader(records), "amd64")
	if len(inventory) != 2 || inventory[installedSoftwareKey{name: "installed-tool"}] != "2.10.0" || inventory[installedSoftwareKey{name: "main-document"}] != "1:2.0-3" {
		t.Fatalf("unexpected installed package inventory: %#v", inventory)
	}
}
