package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type testSoftwareCatalog struct {
	items []softwareCatalogItem
}

func (catalog testSoftwareCatalog) List(context.Context, string) ([]softwareCatalogItem, error) {
	return catalog.items, nil
}

func TestServerSoftwareCatalogForwardsAuthorizationThroughInstall(t *testing.T) {
	payload := []byte("managed software package")
	digest := sha256.Sum256(payload)
	const authorization = "Bearer endpoint-token"
	fileName := installerFileName(runtime.GOOS)
	var listCalls atomic.Int32
	var downloadCalls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.Header.Get("Authorization") != authorization {
			t.Fatalf("authorization was not forwarded to %s", request.URL.Path)
		}
		switch request.URL.Path {
		case "/api/v1/software/packages":
			listCalls.Add(1)
			if request.URL.Query().Get("platform") != runtime.GOOS || request.URL.Query().Get("arch") != runtime.GOARCH {
				t.Fatalf("unexpected catalog filters: %s", request.URL.RawQuery)
			}
			_ = json.NewEncoder(writer).Encode(map[string]any{"items": []map[string]any{{
				"id": "0123456789abcdef0123456789abcdef", "softwareId": "managed-tool",
				"name": "Managed Tool", "publisher": "OpenSoha", "version": "1.0.0",
				"platform": runtime.GOOS, "arch": runtime.GOARCH, "fileName": fileName,
				"sizeBytes": len(payload), "sha256": hex.EncodeToString(digest[:]),
				"downloadPath": "/ignored",
			}}})
		case "/api/v1/software/packages/0123456789abcdef0123456789abcdef/download":
			downloadCalls.Add(1)
			_, _ = writer.Write(payload)
		default:
			http.NotFound(writer, request)
		}
	}))
	defer server.Close()

	catalog, err := newServerSoftwareCatalog(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	catalog.client = server.Client()
	opened := make(chan string, 1)
	library := newSoftwareLibrary(catalog)
	library.client = server.Client()
	library.downloadDir = t.TempDir()
	library.openFile = func(path string) error {
		opened <- path
		return nil
	}
	runtimeAPI := &appRuntime{version: "0.1.0", software: library}

	request := httptest.NewRequest(http.MethodPost, "/app/v1/software/0123456789abcdef0123456789abcdef/install", nil)
	request.Header.Set("Authorization", authorization)
	response := httptest.NewRecorder()
	runtimeAPI.ServeHTTP(response, request)
	if response.Code != http.StatusAccepted {
		t.Fatalf("unexpected install status: %d: %s", response.Code, response.Body.String())
	}
	var started softwareTaskResponse
	if err := json.NewDecoder(response.Body).Decode(&started); err != nil {
		t.Fatal(err)
	}

	deadline := time.Now().Add(3 * time.Second)
	for {
		library.tasksMu.RLock()
		current := library.tasks[started.Task.ID]
		library.tasksMu.RUnlock()
		if current.State == softwareTaskCompleted {
			break
		}
		if current.State == softwareTaskFailed {
			t.Fatalf("install failed: %#v", current)
		}
		if time.Now().After(deadline) {
			t.Fatal("timed out waiting for install task")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if listCalls.Load() != 1 || downloadCalls.Load() != 1 {
		t.Fatalf("unexpected upstream calls: list=%d download=%d", listCalls.Load(), downloadCalls.Load())
	}
	select {
	case <-opened:
	default:
		t.Fatal("system installer was not opened")
	}
}

func TestActiveServerSoftwareCatalogFollowsHostTarget(t *testing.T) {
	newCatalogServer := func(name string) *httptest.Server {
		return httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
			if request.URL.Path != "/api/v1/software/packages" {
				http.NotFound(writer, request)
				return
			}
			_ = json.NewEncoder(writer).Encode(map[string]any{"items": []map[string]any{{
				"id": "0123456789abcdef0123456789abcdef", "softwareId": "managed-tool",
				"name": name, "publisher": "OpenSoha", "version": "1.0.0",
				"platform": runtime.GOOS, "arch": runtime.GOARCH, "fileName": installerFileName(runtime.GOOS),
				"sizeBytes": 1, "sha256": strings.Repeat("a", 64),
			}}})
		}))
	}

	serverA := newCatalogServer("Server A Tool")
	defer serverA.Close()
	serverB := newCatalogServer("Server B Tool")
	defer serverB.Close()

	host, err := newTestAppHost(http.NotFoundHandler(), serverA.URL, nil, false, "test", AppInfo{})
	if err != nil {
		t.Fatal(err)
	}
	catalog := activeServerSoftwareCatalog{host: host}
	items, err := catalog.List(context.Background(), "")
	if err != nil || len(items) != 1 || items[0].Name != "Server A Tool" {
		t.Fatalf("initial catalog = %#v, error = %v", items, err)
	}

	targetB, err := url.Parse(serverB.URL)
	if err != nil {
		t.Fatal(err)
	}
	host.target.Store(targetB)
	items, err = catalog.List(context.Background(), "")
	if err != nil || len(items) != 1 || items[0].Name != "Server B Tool" {
		t.Fatalf("switched catalog = %#v, error = %v", items, err)
	}
}

func TestSoftwareCatalogListHidesDownloadMetadata(t *testing.T) {
	artifact := softwareArtifact{
		Platform: runtime.GOOS,
		Arch:     runtime.GOARCH,
		URL:      "https://downloads.example.com/soha.pkg",
		SHA256:   strings.Repeat("a", 64),
		FileName: "soha.pkg",
		Size:     1024,
	}
	library := newSoftwareLibrary(testSoftwareCatalog{items: []softwareCatalogItem{{
		ID:          "soha-tools",
		Name:        "Soha Tools",
		Description: "Developer tools",
		Publisher:   "OpenSoha",
		Category:    "开发工具",
		Version:     "1.0.0",
		Artifacts:   []softwareArtifact{artifact},
	}}})
	runtimeAPI := &appRuntime{version: "0.1.0", software: library}

	response := httptest.NewRecorder()
	runtimeAPI.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/app/v1/software", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("unexpected status: %d", response.Code)
	}
	if strings.Contains(response.Body.String(), artifact.URL) || strings.Contains(response.Body.String(), artifact.SHA256) {
		t.Fatalf("software response exposed private artifact metadata: %s", response.Body.String())
	}
	var result softwareListResponse
	if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
		t.Fatal(err)
	}
	if len(result.Items) != 1 || result.Items[0].ID != "soha-tools" {
		t.Fatalf("unexpected catalog response: %#v", result)
	}
}

func TestSoftwareInstallDownloadsVerifiesAndOpensPackage(t *testing.T) {
	payload := []byte("verified software package")
	digest := sha256.Sum256(payload)
	server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		writer.Header().Set("Content-Length", "25")
		_, _ = writer.Write(payload)
	}))
	defer server.Close()

	opened := make(chan string, 1)
	fileName := installerFileName(runtime.GOOS)
	library := newSoftwareLibrary(testSoftwareCatalog{items: []softwareCatalogItem{{
		ID:        "verified-tool",
		Name:      "Verified Tool",
		Publisher: "OpenSoha",
		Version:   "1.0.0",
		Artifacts: []softwareArtifact{{
			Platform: runtime.GOOS,
			Arch:     runtime.GOARCH,
			URL:      server.URL + "/" + fileName,
			SHA256:   hex.EncodeToString(digest[:]),
			FileName: fileName,
			Size:     int64(len(payload)),
		}},
	}}})
	library.client = server.Client()
	library.downloadDir = t.TempDir()
	library.openFile = func(path string) error {
		opened <- path
		return nil
	}
	runtimeAPI := &appRuntime{version: "0.1.0", software: library}

	installResponse := httptest.NewRecorder()
	runtimeAPI.ServeHTTP(installResponse, httptest.NewRequest(http.MethodPost, "/app/v1/software/verified-tool/install", nil))
	if installResponse.Code != http.StatusAccepted {
		t.Fatalf("unexpected install status: %d: %s", installResponse.Code, installResponse.Body.String())
	}
	var started softwareTaskResponse
	if err := json.NewDecoder(installResponse.Body).Decode(&started); err != nil {
		t.Fatal(err)
	}

	deadline := time.Now().Add(3 * time.Second)
	for {
		statusResponse := httptest.NewRecorder()
		runtimeAPI.ServeHTTP(statusResponse, httptest.NewRequest(http.MethodGet, "/app/v1/software/tasks/"+started.Task.ID, nil))
		if statusResponse.Code != http.StatusOK {
			t.Fatalf("unexpected task status: %d", statusResponse.Code)
		}
		var current softwareTaskResponse
		if err := json.NewDecoder(statusResponse.Body).Decode(&current); err != nil {
			t.Fatal(err)
		}
		if current.Task.State == softwareTaskCompleted {
			break
		}
		if current.Task.State == softwareTaskFailed {
			t.Fatalf("install failed: %#v", current.Task)
		}
		if time.Now().After(deadline) {
			t.Fatal("timed out waiting for install task")
		}
		time.Sleep(10 * time.Millisecond)
	}

	select {
	case path := <-opened:
		if filepath.Base(path) != fileName {
			t.Fatalf("unexpected installer path: %s", path)
		}
		contents, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if string(contents) != string(payload) {
			t.Fatalf("unexpected installer contents: %q", contents)
		}
	default:
		t.Fatal("system installer was not opened")
	}
}

func TestSoftwareCatalogRejectsInsecureDownloadURL(t *testing.T) {
	library := newSoftwareLibrary(testSoftwareCatalog{items: []softwareCatalogItem{{
		ID:        "unsafe-tool",
		Name:      "Unsafe Tool",
		Publisher: "Example",
		Version:   "1.0.0",
		Artifacts: []softwareArtifact{{
			Platform: runtime.GOOS,
			Arch:     runtime.GOARCH,
			URL:      "http://127.0.0.1/installer.pkg",
			SHA256:   strings.Repeat("0", 64),
			FileName: "installer.pkg",
			Size:     1024,
		}},
	}}})
	runtimeAPI := &appRuntime{version: "0.1.0", software: library}
	response := httptest.NewRecorder()
	runtimeAPI.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/app/v1/software", nil))
	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected insecure software URL to be rejected, got %d", response.Code)
	}
}

func TestSoftwareCatalogRejectsOversizedFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "catalog.json")
	if err := os.WriteFile(path, make([]byte, (2<<20)+1), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := (fileSoftwareCatalog{path: path}).List(context.Background(), ""); err == nil {
		t.Fatal("expected oversized software catalog to be rejected")
	}
}

func installerFileName(platform string) string {
	switch platform {
	case "windows":
		return "verified-tool.exe"
	case "darwin":
		return "verified-tool.pkg"
	default:
		return "verified-tool.AppImage"
	}
}

func TestSoftwareListShowsLatestCompatibleVersionAndLocalUpdateStatus(t *testing.T) {
	fileName := installerFileName(runtime.GOOS)
	if runtime.GOOS == "linux" {
		fileName = "reports.deb"
	}

	makePackage := func(id, version, platform, name string) serverSoftwarePackage {
		return serverSoftwarePackage{
			ID: id, SoftwareID: "com.example.reports", Name: name, Publisher: "Example",
			Version: version, Platform: platform, Arch: runtime.GOARCH, FileName: fileName,
			SHA256: strings.Repeat("a", 64), SizeBytes: 10,
		}
	}
	current := makePackage("current", "2.10.0", runtime.GOOS, "Reports")
	old := makePackage("old", "2.9.0", runtime.GOOS, "Reports")
	foreignArch := makePackage("foreign", "3.0.0", runtime.GOOS, "Reports")
	foreignArch.Arch = "other"
	opaque := makePackage("opaque", "enterprise-r7", runtime.GOOS, "Reports")
	unknown := makePackage("unknown", "1.0.0", runtime.GOOS, "Different product")
	unknown.SoftwareID = "com.example.unknown"
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.URL.Path != "/api/v1/software/packages" || request.Header.Get("Authorization") != "Bearer test" {
			t.Errorf("unexpected catalog request: %s", request.URL)
			http.Error(writer, "unexpected request", http.StatusBadRequest)
			return
		}
		switch request.URL.Query().Get("cursor") {
		case "":
			_ = json.NewEncoder(writer).Encode(map[string]any{"items": []serverSoftwarePackage{old, foreignArch}, "nextCursor": "next"})
		case "next":
			_ = json.NewEncoder(writer).Encode(map[string]any{"items": []serverSoftwarePackage{current, opaque, unknown}})
		default:
			t.Errorf("unexpected cursor: %s", request.URL)
			http.Error(writer, "unexpected cursor", http.StatusBadRequest)
		}
	}))
	defer server.Close()
	catalog, err := newServerSoftwareCatalog(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	library := newSoftwareLibrary(catalog)
	index := make(installedSoftwareVersions)
	key := installationKey(softwareCatalogItem{
		SoftwareID: current.SoftwareID, Name: current.Name, Publisher: current.Publisher,
	}, softwareArtifact{Platform: runtime.GOOS, FileName: fileName})
	if key.name == "" {
		t.Skip("native installation identity unavailable on this target")
	}
	library.installedSoftware = func(context.Context) installedSoftwareVersions { return index }

	for _, test := range []struct {
		name      string
		installed string
		available bool
	}{
		{name: "older local version is upgradable", installed: "2.9.0", available: true},
		{name: "latest already installed", installed: "2.10.0", available: false},
		{name: "newer installation is current", installed: "3.0.0", available: false},
	} {
		t.Run(test.name, func(t *testing.T) {
			index[key] = test.installed
			request := httptest.NewRequest(http.MethodGet, "/app/v1/software", nil)
			request.Header.Set("Authorization", "Bearer test")
			response := httptest.NewRecorder()
			library.ServeHTTP(response, request)
			if response.Code != http.StatusOK {
				t.Fatalf("list failed: %d %s", response.Code, response.Body.String())
			}
			var list softwareListResponse
			if err := json.NewDecoder(response.Body).Decode(&list); err != nil {
				t.Fatal(err)
			}
			if len(list.Items) != 3 || list.Items[0].ID != current.ID || list.Items[1].ID != opaque.ID || list.Items[2].ID != unknown.ID {
				t.Fatalf("unexpected compatible package selection: %#v", list.Items)
			}
			pkg := list.Items[0]
			if pkg.InstalledVersion != test.installed || pkg.UpdateAvailable == nil || *pkg.UpdateAvailable != test.available {
				t.Fatalf("installed match = %#v, want %s and updateAvailable %t", pkg, test.installed, test.available)
			}
			if pkg := list.Items[1]; pkg.InstalledVersion != test.installed || pkg.UpdateAvailable != nil {
				t.Fatalf("opaque version produced a definite upgrade conclusion: %#v", pkg)
			}
			if pkg := list.Items[2]; pkg.InstalledVersion != "" || pkg.UpdateAvailable != nil {
				t.Fatalf("unmatched package claimed an installation: %#v", pkg)
			}
		})
	}
}

func TestServerSoftwareCatalogRejectsRepeatedCursor(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		_, _ = writer.Write([]byte(`{"items":[],"nextCursor":"repeated"}`))
	}))
	defer server.Close()
	catalog, err := newServerSoftwareCatalog(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := catalog.List(t.Context(), ""); err == nil || !strings.Contains(err.Error(), "invalid server software catalog cursor") {
		t.Fatalf("expected a repeated cursor error, got %v", err)
	}
}

func TestInstalledSoftwareRejectsConflictingPackageIdentities(t *testing.T) {
	first := compatibleSoftware{
		item:     softwareCatalogItem{SoftwareID: "app-a", Name: "Editor", Publisher: "Example"},
		artifact: softwareArtifact{Platform: "windows", FileName: "editor.msi"},
	}
	key := installationKey(first.item, first.artifact)
	installed := installedSoftwareVersions{key: "1.2.3"}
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
