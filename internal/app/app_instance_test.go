package app

import (
	"errors"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/opensoha/soha-connect/internal/auth"
	authtest "github.com/opensoha/soha-connect/internal/auth/authtest"
	"github.com/zalando/go-keyring"
)

func TestAppInstanceDefaultPathsPreserved(t *testing.T) {
	configHome, cacheHome := filepath.Join(t.TempDir(), "config"), filepath.Join(t.TempDir(), "cache")
	got, err := resolveAppInstance("", "", configHome, cacheHome)
	want := appInstance{
		configPath:   filepath.Join(configHome, "OpenSoha", "Soha", "config.json"),
		logDirectory: filepath.Join(cacheHome, "OpenSoha", "Soha", "logs"),
		downloadDir:  filepath.Join(cacheHome, "Soha", "downloads"),
		id:           "com.opensoha.app", title: "Soha Connect",
	}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("instance=%+v error=%v, want %+v", got, err, want)
	}
	ring := authtest.NewKeyring()
	if got.keyring(ring) != ring {
		t.Fatal("default instance changed the credential namespace")
	}
}

func TestAppInstanceProfilesDoNotShareState(t *testing.T) {
	configHome, cacheHome := t.TempDir(), t.TempDir()
	seen := map[string]bool{}
	for _, profile := range []string{"", "task115-a", "task115-b"} {
		instance, err := resolveAppInstance(profile, "disabled", configHome, cacheHome)
		if err != nil {
			t.Fatal(err)
		}
		paths := []string{instance.configPath, instance.logDirectory, instance.downloadDir, instance.id, instance.title}
		if profile != "" {
			paths = append(paths, instance.webviewDir)
		}
		for _, path := range paths {
			if path == "" || seen[path] {
				t.Fatalf("shared or empty profile state: %q", path)
			}
			seen[path] = true
		}
		if !instance.networkDisabled {
			t.Fatal("native network mode was not captured")
		}
	}
}

func TestAppInstanceRejectsInvalidOptions(t *testing.T) {
	for _, profile := range []string{"../main", "/absolute", `a\b`, "a.b", "a b", "a\n", "A", "9bad", "-bad", "é", strings.Repeat("a", 49)} {
		if _, err := resolveAppInstance(profile, "disabled", t.TempDir(), t.TempDir()); err == nil {
			t.Errorf("accepted profile %q", profile)
		}
	}
	for _, mode := range []string{"enable", "Disabled", " disabled", "disabled\n", "false"} {
		if _, err := resolveAppInstance("task115", mode, t.TempDir(), t.TempDir()); err == nil {
			t.Errorf("accepted network mode %q", mode)
		}
	}
}

func TestAppInstanceMacBundleCannotFallBackToDefaultProfile(t *testing.T) {
	for _, test := range []struct {
		name, profile, bundleID string
		wantError               bool
	}{
		{"unbundled-default", "", "", false},
		{"default-bundle", "", "com.opensoha.app", false},
		{"development-bundle", "", "com.opensoha.app.dev", false},
		{"missing-profile-environment", "", "com.opensoha.app.profile.task115-a", true},
		{"matching-profile", "task115-a", "com.opensoha.app.profile.task115-a", false},
		{"different-profile", "task115-b", "com.opensoha.app.profile.task115-a", true},
		{"profile-in-default-bundle", "task115-a", "com.opensoha.app", true},
		{"unbundled-profile", "task115-a", "", true},
	} {
		t.Run(test.name, func(t *testing.T) {
			instance, err := resolveAppInstance(test.profile, "disabled", t.TempDir(), t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			if err := validateAppInstanceBundleID(instance, test.bundleID); (err != nil) != test.wantError {
				t.Fatalf("bundle/profile mismatch result=%v, wantError=%v", err, test.wantError)
			}
		})
	}
}

func TestAppProfileCredentialsStayIsolatedAtSameOrigin(t *testing.T) {
	store := authtest.NewKeyring()
	defaultRing := (appInstance{}).keyring(store)
	first := (appInstance{profile: "task115-a"}).keyring(store)
	second := (appInstance{profile: "task115-b"}).keyring(store)
	const account = "https://same-server.example.test"
	for index, ring := range []keyring.Keyring{defaultRing, first, second} {
		if err := ring.Set(auth.KeyringService, account, []string{"default", "first", "second"}[index]); err != nil {
			t.Fatal(err)
		}
	}
	if err := first.Delete(auth.KeyringService, account); err != nil {
		t.Fatal(err)
	}
	if _, err := first.Get(auth.KeyringService, account); !errors.Is(err, keyring.ErrNotFound) {
		t.Fatal("deleted profile still returned a credential or fell back to another profile")
	}
	if err := first.Set(auth.KeyringService, account, "replacement"); err != nil {
		t.Fatal(err)
	}
	if err := first.DeleteAll(auth.KeyringService); err != nil {
		t.Fatal(err)
	}
	if _, err := first.Get(auth.KeyringService, account); !errors.Is(err, keyring.ErrNotFound) {
		t.Fatal("DeleteAll did not clear the selected profile")
	}
	for index, ring := range []keyring.Keyring{defaultRing, second} {
		value, err := ring.Get(auth.KeyringService, account)
		if err != nil || value != []string{"default", "second"}[index] {
			t.Fatalf("another profile credential changed: value=%q error=%v", value, err)
		}
	}
}
