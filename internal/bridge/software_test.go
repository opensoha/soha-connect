package bridge

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/opensoha/soha-connect/internal/auth"
	appconfig "github.com/opensoha/soha-connect/internal/config"
	"github.com/opensoha/soha-connect/internal/software"
)

type testSoftwareCatalog struct {
	items []software.Item
}

func (catalog testSoftwareCatalog) List(context.Context, string) ([]software.Item, error) {
	return catalog.items, nil
}

func authenticatedSoftwareTestHost(t *testing.T, serverURL string, config *appconfig.Store) *Host {
	t.Helper()
	host, err := newTestAppHost(http.NotFoundHandler(), serverURL, config, false, "test", AppInfo{})
	if err != nil {
		t.Fatal(err)
	}
	if !host.markAuthenticated(host.target.Load(), "refresh", auth.ResponseScope{
		Generation: host.NativeUIScopeSnapshot().Generation, UserID: "user", SessionID: "session",
	}) {
		t.Fatal("initial login rejected")
	}
	return host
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

	catalog, err := software.NewServerCatalog(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	opened := make(chan string, 1)
	library := newSoftwareLibrary(authenticatedSoftwareTestHost(t, server.URL, nil), catalog)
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
		if current.State == software.Completed {
			break
		}
		if current.State == software.Failed {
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

	originalTarget := context.WithValue(context.Background(), proxyTargetContextKey{}, host.target.Load())
	targetB, err := url.Parse(serverB.URL)
	if err != nil {
		t.Fatal(err)
	}
	host.target.Store(targetB)
	items, err = catalog.List(context.Background(), "")
	if err != nil || len(items) != 1 || items[0].Name != "Server B Tool" {
		t.Fatalf("switched catalog = %#v, error = %v", items, err)
	}
	items, err = catalog.List(originalTarget, "")
	if err != nil || len(items) != 1 || items[0].Name != "Server A Tool" {
		t.Fatalf("scoped catalog = %#v, error = %v", items, err)
	}
}

func TestSoftwareCatalogListHidesDownloadMetadata(t *testing.T) {
	artifact := software.Artifact{
		Platform: runtime.GOOS,
		Arch:     runtime.GOARCH,
		URL:      "https://downloads.example.com/soha.pkg",
		SHA256:   strings.Repeat("a", 64),
		FileName: "soha.pkg",
		Size:     1024,
	}
	library := newSoftwareLibrary(nil, testSoftwareCatalog{items: []software.Item{{
		ID:          "soha-tools",
		Name:        "Soha Tools",
		Description: "Developer tools",
		Publisher:   "OpenSoha",
		Category:    "开发工具",
		Version:     "1.0.0",
		Artifacts:   []software.Artifact{artifact},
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
	library := newSoftwareLibrary(authenticatedSoftwareTestHost(t, server.URL, nil), testSoftwareCatalog{items: []software.Item{{
		ID:        "verified-tool",
		Name:      "Verified Tool",
		Publisher: "OpenSoha",
		Version:   "1.0.0",
		Artifacts: []software.Artifact{{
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
		if current.Task.State == software.Completed {
			break
		}
		if current.Task.State == software.Failed {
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

func TestSoftwareInstallRequiresSession(t *testing.T) {
	host, err := newTestAppHost(http.NotFoundHandler(), "https://current.example.com", nil, false, "test", AppInfo{})
	if err != nil {
		t.Fatal(err)
	}
	host.setRuntimeAPI(&appRuntime{software: newSoftwareLibrary(host, nil), networkDisabled: true})
	serveSoftwareTestRequest(t, host, http.MethodPost, "/app/v1/software/verified-tool/install", "{}", http.StatusUnauthorized)
}

func TestSoftwareInstallFollowsAuthenticatedSession(t *testing.T) {
	const source = "https://current.example.com"
	const target = "https://next.example.com"
	payload := "verified software package"
	digest := sha256.Sum256([]byte(payload))
	catalog := testSoftwareCatalog{items: []software.Item{{
		ID: "verified-tool", Name: "Verified Tool", Publisher: "OpenSoha", Version: "1.0.0",
		Artifacts: []software.Artifact{{
			Platform: runtime.GOOS, Arch: runtime.GOARCH, URL: "https://packages.example.com/tool",
			SHA256: hex.EncodeToString(digest[:]), FileName: installerFileName(runtime.GOOS), Size: int64(len(payload)),
		}},
	}}}
	for _, scenario := range []struct {
		name      string
		cancelled bool
		change    func(*testing.T, *Host)
	}{
		{name: "local sign-out", cancelled: true, change: func(t *testing.T, host *Host) {
			serveSoftwareTestRequest(t, host, http.MethodPost, "/app/v1/session/clear", "{}", http.StatusOK)
		}},
		{name: "failed upstream logout", cancelled: true, change: func(t *testing.T, host *Host) {
			host.proxy.Transport = roundTripFunc(func(*http.Request) (*http.Response, error) {
				return &http.Response{StatusCode: http.StatusBadGateway, Body: http.NoBody}, nil
			})
			serveSoftwareTestRequest(t, host, http.MethodPost, "/api/v1/auth/logout", "{}", http.StatusBadGateway)
		}},
		{name: "same account signs in again", cancelled: true, change: func(t *testing.T, host *Host) {
			serveSoftwareTestRequest(t, host, http.MethodPost, "/app/v1/session/clear", "{}", http.StatusOK)
			if !host.markAuthenticated(host.target.Load(), "second-refresh", auth.ResponseScope{
				Generation: host.NativeUIScopeSnapshot().Generation, UserID: "user", SessionID: "second-session",
			}) {
				t.Fatal("new login rejected")
			}
		}},
		{name: "server switch preparation", cancelled: true, change: func(t *testing.T, host *Host) {
			host.client.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
				body := map[string]string{
					"/api/v1/healthz":            `{"status":"ok"}`,
					"/api/v1/readyz":             `{"status":"ready"}`,
					"/api/v1/auth/login-options": `{"data":{"verification":{"sliderEnabled":false}}}`,
				}[r.URL.Path]
				return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
			})
			serveSoftwareTestRequest(t, host, http.MethodPost, "/app/v1/connections/switch", `{"serverUrl":"`+target+`"}`, http.StatusOK)
			if !host.hasPendingSwitch() || host.target.Load().String() != source {
				t.Fatal("switch was not prepared before activation")
			}
		}},
		{name: "refresh changes account", cancelled: true, change: func(t *testing.T, host *Host) {
			if !host.markRefreshed(host.target.Load(), "refresh", "changed-refresh", auth.ResponseScope{
				Generation: host.NativeUIScopeSnapshot().Generation, UserID: "other-user", SessionID: "other-session",
			}) {
				t.Fatal("identity-changing refresh rejected")
			}
		}},
		{name: "refresh preserves account and session", change: func(t *testing.T, host *Host) {
			if !host.markRefreshed(host.target.Load(), "refresh", "rotated-refresh", auth.ResponseScope{
				Generation: host.NativeUIScopeSnapshot().Generation, UserID: "user", SessionID: "session",
			}) {
				t.Fatal("refresh rejected")
			}
		}},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			host := authenticatedSoftwareTestHost(t, source, appconfig.NewStore(filepath.Join(t.TempDir(), "config.json")))
			library := newSoftwareLibrary(host, catalog)
			library.downloadDir = t.TempDir()
			host.setRuntimeAPI(&appRuntime{software: library, networkDisabled: true})
			started := make(chan *http.Request, 1)
			release := make(chan struct{})
			var unblock sync.Once
			resume := func() { unblock.Do(func() { close(release) }) }
			defer resume()
			library.client = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				started <- r
				<-release
				return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(payload))}, nil
			})}
			opened := make(chan string, 1)
			library.openFile = func(path string) error {
				opened <- path
				return nil
			}
			body := serveSoftwareTestRequest(t, host, http.MethodPost, "/app/v1/software/verified-tool/install", "{}", http.StatusAccepted)
			var install softwareTaskResponse
			if err := json.Unmarshal(body, &install); err != nil {
				t.Fatal(err)
			}
			var download *http.Request
			select {
			case download = <-started:
			case <-time.After(5 * time.Second):
				t.Fatal("download did not start")
			}
			scenario.change(t, host)
			contextErr := download.Context().Err()
			// A transport may deliver an already-verified artifact after cancellation.
			resume()
			result := waitSoftwareTestTask(t, library, install.Task.ID)

			if scenario.cancelled {
				if contextErr == nil || result.State != software.Failed || !strings.Contains(result.Message, "安装已取消") || len(opened) != 0 {
					t.Fatalf("old download context = %v, task = %+v, installer launches = %d", contextErr, result, len(opened))
				}
				entries, err := os.ReadDir(library.downloadDir)
				if err != nil || len(entries) != 0 {
					t.Fatalf("cancelled package retained: %v, %v", entries, err)
				}
			} else if contextErr != nil || result.State != software.Completed || len(opened) != 1 {
				t.Fatalf("same-session download context = %v, task = %+v, installer launches = %d", contextErr, result, len(opened))
			}
		})
	}
}

func serveSoftwareTestRequest(t *testing.T, host *Host, method, path, body string, want int) []byte {
	t.Helper()
	response := httptest.NewRecorder()
	host.ServeHTTP(response, newJSONRequest(method, path, body))
	if response.Code != want {
		t.Fatalf("%s status = %d, want %d: %s", path, response.Code, want, response.Body)
	}
	return response.Body.Bytes()
}

func waitSoftwareTestTask(t *testing.T, library *softwareLibrary, id string) softwareInstallTask {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(time.Millisecond) {
		library.tasksMu.RLock()
		task := library.tasks[id]
		library.tasksMu.RUnlock()
		if task.State == software.Completed || task.State == software.Failed {
			return task
		}
	}
	t.Fatal("timed out waiting for install task")
	return softwareInstallTask{}
}

func TestSoftwareCatalogRejectsInsecureDownloadURL(t *testing.T) {
	library := newSoftwareLibrary(nil, testSoftwareCatalog{items: []software.Item{{
		ID:        "unsafe-tool",
		Name:      "Unsafe Tool",
		Publisher: "Example",
		Version:   "1.0.0",
		Artifacts: []software.Artifact{{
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

	makePackage := func(id, version, platform, name string) software.ServerPackage {
		return software.ServerPackage{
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
			_ = json.NewEncoder(writer).Encode(map[string]any{"items": []software.ServerPackage{old, foreignArch}, "nextCursor": "next"})
		case "next":
			_ = json.NewEncoder(writer).Encode(map[string]any{"items": []software.ServerPackage{current, opaque, unknown}})
		default:
			t.Errorf("unexpected cursor: %s", request.URL)
			http.Error(writer, "unexpected cursor", http.StatusBadRequest)
		}
	}))
	defer server.Close()
	catalog, err := software.NewServerCatalog(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	library := newSoftwareLibrary(nil, catalog)
	index := make(software.InstalledVersions)
	key := software.InstallationKey(software.Item{
		SoftwareID: current.SoftwareID, Name: current.Name, Publisher: current.Publisher,
	}, software.Artifact{Platform: runtime.GOOS, FileName: fileName})
	if key == (software.InstalledKey{}) {
		t.Skip("native installation identity unavailable on this target")
	}
	library.installedSoftware = func(context.Context) software.InstalledVersions { return index }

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

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestSoftwareCatalogPropagatesUpstreamAuthErrors(t *testing.T) {
	cases := []struct {
		name           string
		method         string
		path           string
		upstreamStatus int
		wantStatus     int
		wantCode       string
	}{
		{
			name:           "list preserves 401 unauthorized",
			method:         http.MethodGet,
			path:           "/app/v1/software",
			upstreamStatus: http.StatusUnauthorized,
			wantStatus:     http.StatusUnauthorized,
			wantCode:       "unauthorized",
		},
		{
			name:           "list preserves 403 forbidden",
			method:         http.MethodGet,
			path:           "/app/v1/software",
			upstreamStatus: http.StatusForbidden,
			wantStatus:     http.StatusForbidden,
			wantCode:       "forbidden",
		},
		{
			name:           "install preserves 401 unauthorized",
			method:         http.MethodPost,
			path:           "/app/v1/software/0123456789abcdef0123456789abcdef/install",
			upstreamStatus: http.StatusUnauthorized,
			wantStatus:     http.StatusUnauthorized,
			wantCode:       "unauthorized",
		},
		{
			name:           "list maps 500 to 503 catalog_unavailable",
			method:         http.MethodGet,
			path:           "/app/v1/software",
			upstreamStatus: http.StatusInternalServerError,
			wantStatus:     http.StatusServiceUnavailable,
			wantCode:       "catalog_unavailable",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
				writer.WriteHeader(tc.upstreamStatus)
			}))
			defer server.Close()

			catalog, err := software.NewServerCatalog(server.URL)
			if err != nil {
				t.Fatal(err)
			}
			host := authenticatedSoftwareTestHost(t, server.URL, nil)
			library := newSoftwareLibrary(host, catalog)
			runtimeAPI := &appRuntime{version: "0.1.0", software: library}

			request := httptest.NewRequest(tc.method, tc.path, nil)
			request.Header.Set("Authorization", "Bearer expired-token")
			response := httptest.NewRecorder()
			runtimeAPI.ServeHTTP(response, request)

			if response.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d (body: %s)", response.Code, tc.wantStatus, response.Body.String())
			}
			var payload struct {
				Error struct {
					Code string `json:"code"`
				} `json:"error"`
			}
			if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
				t.Fatal(err)
			}
			if payload.Error.Code != tc.wantCode {
				t.Fatalf("error.code = %q, want %q", payload.Error.Code, tc.wantCode)
			}
		})
	}
}

func TestSoftwareCatalogListHonorsBlockedCredentialsAndPendingSwitch(t *testing.T) {
	var upstreamCalls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		upstreamCalls.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()
	catalog, err := software.NewServerCatalog(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	host := authenticatedSoftwareTestHost(t, server.URL, nil)
	library := newSoftwareLibrary(host, catalog)
	runtimeAPI := &appRuntime{version: "0.1.0", software: library}

	host.credentialsBlocked.Store(true)
	req := httptest.NewRequest(http.MethodGet, "/app/v1/software", nil)
	req.Header.Set("Authorization", "Bearer old")
	rec := httptest.NewRecorder()
	runtimeAPI.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized || upstreamCalls.Load() != 0 {
		t.Fatalf("blocked list status=%d upstream=%d", rec.Code, upstreamCalls.Load())
	}

	host.credentialsBlocked.Store(false)
	target, _ := url.Parse("https://other.example")
	host.pendingMu.Lock()
	host.pending = target
	host.pendingMu.Unlock()
	rec = httptest.NewRecorder()
	runtimeAPI.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable || upstreamCalls.Load() != 0 {
		t.Fatalf("pending switch list status=%d upstream=%d", rec.Code, upstreamCalls.Load())
	}
}
