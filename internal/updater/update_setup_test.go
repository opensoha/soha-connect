package updater

import (
	"encoding/base64"
	"testing"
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
