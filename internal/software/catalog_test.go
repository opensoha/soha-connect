package software

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestSoftwareCatalogRejectsOversizedFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "catalog.json")
	if err := os.WriteFile(path, make([]byte, (2<<20)+1), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := (FileCatalog{Path: path}).List(context.Background(), ""); err == nil {
		t.Fatal("expected oversized software catalog to be rejected")
	}
}

func TestServerSoftwareCatalogRejectsRepeatedCursor(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		_, _ = writer.Write([]byte(`{"items":[],"nextCursor":"repeated"}`))
	}))
	defer server.Close()
	catalog, err := NewServerCatalog(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := catalog.List(t.Context(), ""); err == nil || !strings.Contains(err.Error(), "invalid server software catalog cursor") {
		t.Fatalf("expected a repeated cursor error, got %v", err)
	}
}

func TestInstalledSoftwareRejectsConflictingPackageIdentities(t *testing.T) {
	first := compatibleSoftware{
		item:     Item{SoftwareID: "app-a", Name: "Editor", Publisher: "Example"},
		artifact: Artifact{Platform: "windows", FileName: "editor.msi"},
	}
	key := InstallationKey(first.item, first.artifact)
	installed := InstalledVersions{key: "1.2.3"}
	other := first
	other.item.ID = "new-package"
	installed.excludeAmbiguousPackages([]compatibleSoftware{first, other})
	if installed[key] != "1.2.3" {
		t.Fatal("same application was treated as a conflict")
	}
	other.item.SoftwareID = "app-b"
	installed.excludeAmbiguousPackages([]compatibleSoftware{first, other})
	if installed[key] != "" {
		t.Fatal("different software ids matched the same uninstall entry")
	}
}

func TestPackagesPreservesSoftwareID(t *testing.T) {
	items := []Item{{
		ID:         "b9ae9bd3-4679-4c11-9698-51e4adee45e9",
		SoftwareID: "chrome",
		Name:       "Google Chrome",
		Publisher:  "Google LLC",
		Version:    "134.0.6998.89",
		Artifacts: []Artifact{{
			Platform: runtime.GOOS,
			Arch:     runtime.GOARCH,
			URL:      "https://example.com/chrome.dmg",
			FileName: "chrome.dmg",
			Size:     6144,
		}},
	}}
	pkgs := Packages(t.Context(), items, nil)
	if len(pkgs) != 1 || pkgs[0].SoftwareID != "chrome" {
		t.Fatalf("expected SoftwareID=chrome, got %#v", pkgs)
	}
}

func TestValidateCatalogRejectsParentDirAndOversizedFileName(t *testing.T) {
	base := Item{
		ID: "pkg-1", Name: "Tool", Publisher: "OpenSoha", Version: "1.0.0",
		Artifacts: []Artifact{{
			Platform: "darwin", Arch: "arm64", URL: "https://example.com/pkg",
			SHA256: strings.Repeat("a", 64), Size: 10,
		}},
	}
	for _, name := range []string{"..", ".", "../tool.exe", `dir\tool.exe`, strings.Repeat("a", 256)} {
		item := base
		item.Artifacts = append([]Artifact(nil), base.Artifacts...)
		item.Artifacts[0].FileName = name
		if err := ValidateCatalog([]Item{item}); err == nil {
			t.Fatalf("expected fileName %q to be rejected", name)
		}
	}
}
