package bridge

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/opensoha/soha-connect/internal/auth/authtest"
	"github.com/opensoha/soha-connect/internal/config"
)

func TestNewBindsDesktopRuntimeOnlyOnDesktop(t *testing.T) {
	for _, tc := range []struct {
		name   string
		mobile bool
		want   int
	}{
		{"desktop", false, http.StatusOK},
		{"mobile", true, http.StatusNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			opts := Options{
				Server:  config.Server{ServerURL: "https://office.example.test", Source: config.SourceSaved, CredentialsBlocked: true},
				Info:    AppInfo{Version: "1.2.3", DeviceID: "device", LogDirectory: t.TempDir()},
				Keyring: authtest.NewKeyring(), NetworkDisabled: true, Mobile: tc.mobile,
				DownloadDir: t.TempDir(),
			}
			host, err := New(opts)
			if err != nil {
				t.Fatal(err)
			}
			if !host.credentialsBlocked.Load() || !host.networkDisabled || !host.nativeRuntime.networkDisabled {
				t.Fatal("startup lost the credential block or native network isolation")
			}
			if host.nativeRuntime.software.downloadDir != opts.DownloadDir || host.NativeUIScopeSnapshot().ServerURL != opts.Server.ServerURL {
				t.Fatal("runtime did not inherit the selected profile and server")
			}
			response := httptest.NewRecorder()
			host.ServeHTTP(response, newJSONRequest(http.MethodGet, "/app/v1/info", ""))
			if response.Code != tc.want {
				t.Fatalf("unexpected runtime status %d", response.Code)
			}
			if !tc.mobile {
				var info appInfo
				if err := json.Unmarshal(response.Body.Bytes(), &info); err != nil || info.Version != opts.Info.Version {
					t.Fatalf("runtime version = %q, error = %v", info.Version, err)
				}
			}
		})
	}
}
