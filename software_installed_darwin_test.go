//go:build !server && !ios

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestDiscoverMacApplicationsUsesBundleIdentityAndSuppressesConflictingVersions(t *testing.T) {
	root := t.TempDir()
	writeBundle := func(name, id, version string) {
		t.Helper()
		contents := filepath.Join(root, name+".app", "Contents")
		if err := os.MkdirAll(contents, 0700); err != nil {
			t.Fatal(err)
		}
		plist := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
	<key>CFBundleIdentifier</key><string>%s</string>
	<key>CFBundleShortVersionString</key><string>%s</string>
</dict></plist>`, id, version)
		if err := os.WriteFile(filepath.Join(contents, "Info.plist"), []byte(plist), 0600); err != nil {
			t.Fatal(err)
		}
	}
	writeBundle("Renamed report tool", "com.example.Reports", "2.10.0")
	writeBundle("Original report tool", "com.example.Reports", "2.10.0")
	writeBundle("Legacy ledger", "com.example.Ledger", "1.0.0")
	writeBundle("New ledger", "com.example.Ledger", "2.0.0")
	inventory := discoverMacApplications(t.Context(), []string{root})
	if got := inventory[installedSoftwareKey{name: "com.example.reports"}]; got != "2.10.0" {
		t.Fatalf("installed reports version = %q, want 2.10.0", got)
	}
	if got := inventory[installedSoftwareKey{name: "com.example.ledger"}]; got != "" {
		t.Fatalf("a conflicting installation produced a version: %q", got)
	}
}
