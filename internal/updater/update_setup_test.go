package updater

import (
	"encoding/base64"
	"testing"
	"time"

	"github.com/wailsapp/wails/v3/pkg/updater"
)

func TestConfigureRejectsInvalidBuildSettingsBeforeInit(t *testing.T) {
	for _, tc := range []struct {
		mode, key string
		wantErr   bool
	}{
		{"", "", false},
		{" disabled ", "", false},
		{"unexpected", "", true},
		{"production", "", true},
		{"test", base64.StdEncoding.EncodeToString(make([]byte, 32)), true},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			t.Setenv("SOHA_APP_UPDATE_MANIFEST_URL", "http://updates.example.com/manifest")
			enabled, err := Configure(nil, "0.2.0", tc.mode, tc.key)
			if enabled || (err != nil) != tc.wantErr {
				t.Fatalf("enabled=%v, err=%v", enabled, err)
			}
		})
	}
}

func TestParseManifestURL(t *testing.T) {
	for _, raw := range []string{"https://", "https:/foo", "https://:443/file", "https://updates.example:", "https://updates.example:0", "http://localhost:65536/file", "https://user:pass@updates.example/file", "https://updates.example/file#fragment", "http://updates.example/file", "file:///manifest"} {
		if _, err := parseManifestURL(raw); err == nil {
			t.Errorf("accepted invalid URL %q", raw)
		}
	}
	for _, raw := range []string{"https://updates.example/manifest", "https://updates.example:8443/manifest?version=1", "http://localhost:8080/manifest", "http://127.0.0.1/file", "http://[::1]:8080/file"} {
		if _, err := parseManifestURL(raw); err != nil {
			t.Errorf("rejected %q: %v", raw, err)
		}
	}
}

func TestUpdateChannelsMatchBuildMode(t *testing.T) {
	req := updater.CheckRequest{CurrentVersion: "0.1.0", Platform: "darwin", Arch: "arm64"}
	for mode, expected := range map[updateBuildMode]string{updateModeTest: "test", updateModeProduction: "stable", updateModeDisabled: "", "unknown": ""} {
		if mode.channel() != expected {
			t.Fatalf("unexpected channel for mode %q", mode)
		}
		provider := signedManifestProvider{mode: mode}
		for _, channel := range []string{"test", "stable", "", "production"} {
			manifest := updateManifest{SchemaVersion: 1, Version: "0.2.0", PublishedAt: time.Now(), Channel: channel}
			err := provider.validateManifest(&manifest, req)
			if (err == nil) != (expected != "" && channel == expected) {
				t.Errorf("mode %q channel %q: %v", mode, channel, err)
			}
		}
	}
}
