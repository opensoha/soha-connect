package bridge

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	appconfig "github.com/opensoha/soha-connect/internal/config"
)

func TestConnectionConfigureSavesOfflineWithoutHealthProbe(t *testing.T) {
	store := appconfig.NewStore(filepath.Join(t.TempDir(), "config.json"))
	host, err := newTestAppHost(http.NotFoundHandler(), appconfig.DefaultServerURL, store, false, appconfig.SourceDefault, AppInfo{})
	if err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	host.ServeHTTP(response, newJSONRequest(http.MethodPost, hostPrefix+"/connections/configure", `{"serverUrl":"https://offline.example.com"}`))
	if response.Code != http.StatusOK {
		t.Fatalf("configure status = %d body=%s", response.Code, response.Body.String())
	}
	state := decodeHostState(t, response)
	if state.ServerURL != "https://offline.example.com" || state.ConfigurationSource != appconfig.SourceSaved || state.ManagedByEnvironment {
		t.Fatalf("state = %#v", state)
	}
	saved, err := store.Load()
	if err != nil || saved.ServerURL != "https://offline.example.com" || !saved.CredentialsBlocked {
		t.Fatalf("saved config = %#v, %v", saved, err)
	}
}

func TestConnectionConfigureRejectsInvalidURL(t *testing.T) {
	host, err := newTestAppHost(http.NotFoundHandler(), appconfig.DefaultServerURL, appconfig.NewStore(filepath.Join(t.TempDir(), "config.json")), false, appconfig.SourceDefault, AppInfo{})
	if err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	host.ServeHTTP(response, newJSONRequest(http.MethodPost, hostPrefix+"/connections/configure", `{"serverUrl":"http://remote.example.com"}`))
	if response.Code != http.StatusUnprocessableEntity {
		t.Fatalf("configure status = %d body=%s", response.Code, response.Body.String())
	}
}

func TestConnectionResetUsesMachinePresetAndDeletesUserOverride(t *testing.T) {
	dir := t.TempDir()
	store := appconfig.NewStore(filepath.Join(dir, "config.json"))
	if err := store.Save("https://saved.example.com", true); err != nil {
		t.Fatal(err)
	}
	host, err := newTestAppHost(http.NotFoundHandler(), "https://saved.example.com", store, false, appconfig.SourceSaved, AppInfo{})
	if err != nil {
		t.Fatal(err)
	}
	host.setServerResolution("https://preset.example.com", "", appconfig.UnavailableAllocationStore{}, nil)
	response := httptest.NewRecorder()
	host.ServeHTTP(response, newJSONRequest(http.MethodPost, hostPrefix+"/connections/reset", `{}`))
	if response.Code != http.StatusOK {
		t.Fatalf("reset status = %d body=%s", response.Code, response.Body.String())
	}
	state := decodeHostState(t, response)
	if state.ServerURL != "https://preset.example.com" || state.ConfigurationSource != appconfig.SourcePreset {
		t.Fatalf("state = %#v", state)
	}
	if _, err := store.Load(); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("user override still present: %v", err)
	}
}

func TestHostedAllocationRetryUsesCachedAliasWithoutNetwork(t *testing.T) {
	var requests atomic.Int32
	allocator := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		requests.Add(1)
	}))
	defer allocator.Close()
	store := appconfig.NewFileAllocationStore(t.TempDir())
	if err := store.Save(appconfig.AllocationState{Credential: "abcdefghijklmnopqrstuvwxyz123456", Alias: "k7m2x9b4"}); err != nil {
		t.Fatal(err)
	}
	host, err := newTestAppHost(http.NotFoundHandler(), appconfig.DefaultServerURL, nil, false, appconfig.SourceHosted, AppInfo{})
	if err != nil {
		t.Fatal(err)
	}
	host.setServerResolution("", allocator.URL, store, &appconfig.AllocationStatus{Status: appconfig.AllocationFailed, Code: "machine_allocation_unavailable", Retryable: true})
	response := httptest.NewRecorder()
	host.ServeHTTP(response, newJSONRequest(http.MethodPost, hostPrefix+"/hosted-allocation/retry", `{}`))
	if response.Code != http.StatusOK {
		t.Fatalf("retry status = %d body=%s", response.Code, response.Body.String())
	}
	state := decodeHostState(t, response)
	if state.ServerURL != "https://k7m2x9b4.app.opensoha.com" || state.ConfigurationSource != appconfig.SourceHosted ||
		state.HostedAllocation == nil || state.HostedAllocation.Status != appconfig.AllocationResolved {
		t.Fatalf("state = %#v", state)
	}
	if requests.Load() != 0 {
		t.Fatalf("allocator requests = %d, want 0 for cached alias", requests.Load())
	}
}

func TestHostedAllocationRetryFailureKeepsCurrentTarget(t *testing.T) {
	host, err := newTestAppHost(http.NotFoundHandler(), appconfig.DefaultServerURL, nil, false, appconfig.SourceHosted, AppInfo{})
	if err != nil {
		t.Fatal(err)
	}
	host.setServerResolution("", "https://allocator.example.com/allocate", appconfig.UnavailableAllocationStore{}, &appconfig.AllocationStatus{Status: appconfig.AllocationFailed})
	response := httptest.NewRecorder()
	host.ServeHTTP(response, newJSONRequest(http.MethodPost, hostPrefix+"/hosted-allocation/retry", `{}`))
	if response.Code != http.StatusOK {
		t.Fatalf("retry status = %d body=%s", response.Code, response.Body.String())
	}
	state := decodeHostState(t, response)
	if state.ServerURL != appconfig.DefaultServerURL || state.HostedAllocation == nil ||
		state.HostedAllocation.Status != appconfig.AllocationFailed ||
		state.HostedAllocation.Code != "machine_allocation_unavailable" {
		t.Fatalf("state = %#v", state)
	}
}

func TestHostedAllocationRetryRejectedWhenUserServerIsActive(t *testing.T) {
	host, err := newTestAppHost(http.NotFoundHandler(), "https://saved.example.com", nil, false, appconfig.SourceSaved, AppInfo{})
	if err != nil {
		t.Fatal(err)
	}
	host.setServerResolution("", "https://allocator.example.com/allocate", appconfig.UnavailableAllocationStore{}, nil)
	response := httptest.NewRecorder()
	host.ServeHTTP(response, newJSONRequest(http.MethodPost, hostPrefix+"/hosted-allocation/retry", `{}`))
	if response.Code != http.StatusConflict {
		t.Fatalf("retry status = %d body=%s", response.Code, response.Body.String())
	}
}

func decodeHostState(t *testing.T, response *httptest.ResponseRecorder) hostState {
	t.Helper()
	var envelope struct {
		Data hostState `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	return envelope.Data
}

func TestOfflineServerChangeRejectsAuthenticatedScope(t *testing.T) {
	store := appconfig.NewStore(filepath.Join(t.TempDir(), "config.json"))
	host, err := newTestAppHost(http.NotFoundHandler(), "https://active.example.com", store, false, appconfig.SourceSaved, AppInfo{})
	if err != nil {
		t.Fatal(err)
	}
	host.nativeScope.Authenticated = true
	for _, path := range []string{"/connections/configure", "/connections/reset"} {
		response := httptest.NewRecorder()
		body := `{}`
		if path == "/connections/configure" {
			body = `{"serverUrl":"https://offline.example.com"}`
		}
		host.ServeHTTP(response, newJSONRequest(http.MethodPost, hostPrefix+path, body))
		if response.Code != http.StatusConflict || host.target.Load().String() != "https://active.example.com" {
			t.Fatalf("%s replaced the authenticated server: %d %s", path, response.Code, response.Body.String())
		}
	}
}
