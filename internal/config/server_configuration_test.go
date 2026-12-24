package config

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestLoadMachineServerPreset(t *testing.T) {
	t.Run("plain UTF-8 override", func(t *testing.T) {
		dir := t.TempDir()
		if err := os.WriteFile(filepath.Join(dir, machineServerPresetFilename), []byte("  https://soha.example.com/  \n"), 0o600); err != nil {
			t.Fatal(err)
		}
		got, err := LoadMachineServerPreset(dir)
		if err != nil || got != "https://soha.example.com" {
			t.Fatalf("preset = %q, %v", got, err)
		}
	})
	t.Run("BOM accepted", func(t *testing.T) {
		dir := t.TempDir()
		if err := os.WriteFile(filepath.Join(dir, machineServerPresetFilename), []byte("\xef\xbb\xbfhttps://soha.example.com"), 0o600); err != nil {
			t.Fatal(err)
		}
		got, err := LoadMachineServerPreset(dir)
		if err != nil || got != "https://soha.example.com" {
			t.Fatalf("preset = %q, %v", got, err)
		}
	})
	for name, contents := range map[string]string{
		"remote HTTP": "http://soha.example.com",
		"credentials": "https://user:secret@soha.example.com",
		"path":        "https://soha.example.com/base",
		"query":       "https://soha.example.com?token=secret",
		"empty":       "\n\n",
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			if err := os.WriteFile(filepath.Join(dir, machineServerPresetFilename), []byte(contents), 0o600); err != nil {
				t.Fatal(err)
			}
			if got, err := LoadMachineServerPreset(dir); err == nil || got != "" {
				t.Fatalf("invalid preset accepted: %q, %v", got, err)
			}
		})
	}
	t.Run("missing", func(t *testing.T) {
		if _, err := LoadMachineServerPreset(t.TempDir()); !os.IsNotExist(err) {
			t.Fatalf("missing preset error = %v", err)
		}
	})
}

func TestHostedAllocatorConfigurationRequiresHTTPS(t *testing.T) {
	for _, raw := range []string{
		"http://allocator.example.com/allocate",
		"https://user:secret@allocator.example.com/allocate",
		"https://allocator.example.com/allocate?token=secret",
		"https://allocator.example.com/allocate#fragment",
		"",
	} {
		if _, err := normalizeHostedAllocatorURL(raw); err == nil {
			t.Fatalf("allocator URL accepted: %q", raw)
		}
	}
	got, err := normalizeHostedAllocatorURL("https://allocator.example.com/v1/device-allocations")
	if err != nil || got != "https://allocator.example.com/v1/device-allocations" {
		t.Fatalf("allocator URL = %q, %v", got, err)
	}
}

func TestResolveServerConfigurationPriority(t *testing.T) {
	saved := &StoredConfig{Version: configVersion, ServerURL: "https://saved.example.com"}
	unreachable := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Fatal("allocator contacted when a higher-priority source exists")
	}))
	defer unreachable.Close()

	config := ResolveServer(ServerInput{
		EnvironmentURL: "https://environment.example.com",
		SavedConfig:    saved,
		PresetURL:      "https://preset.example.com",
		AllocatorURL:   unreachable.URL,
		DefaultURL:     DefaultServerURL,
	})
	if config.ServerURL != "https://environment.example.com" || !config.Locked || config.Source != configurationSourceEnvironment {
		t.Fatalf("environment priority = %#v", config)
	}

	config = ResolveServer(ServerInput{
		SavedConfig:  saved,
		PresetURL:    "https://preset.example.com",
		AllocatorURL: unreachable.URL,
		DefaultURL:   DefaultServerURL,
	})
	if config.ServerURL != "https://saved.example.com" || config.Source != SourceSaved {
		t.Fatalf("saved priority = %#v", config)
	}

	config = ResolveServer(ServerInput{
		PresetURL:    "https://preset.example.com",
		AllocatorURL: unreachable.URL,
		DefaultURL:   DefaultServerURL,
	})
	if config.ServerURL != "https://preset.example.com" || config.Source != SourcePreset {
		t.Fatalf("preset priority = %#v", config)
	}

	config = ResolveServer(ServerInput{DefaultURL: DefaultServerURL})
	if config.ServerURL != DefaultServerURL || config.Source != SourceDefault {
		t.Fatalf("development default = %#v", config)
	}
}

func TestAllocateHostedAliasUsesIPCAndValidatesAlias(t *testing.T) {
	prev := callHostedAlias
	defer func() { callHostedAlias = prev }()

	callHostedAlias = func(context.Context) (string, error) { return "k7m2x9b4", nil }
	alias, status := AllocateHostedAlias(context.Background())
	if alias != "k7m2x9b4" || status.Status != AllocationResolved || status.Alias != "k7m2x9b4" {
		t.Fatalf("resolved allocation = %q, %#v", alias, status)
	}

	callHostedAlias = func(context.Context) (string, error) { return "INVALID!", nil }
	alias, status = AllocateHostedAlias(context.Background())
	if alias != "" || status.Status != AllocationFailed || status.Code != "machine_allocation_unavailable" || !status.Retryable {
		t.Fatalf("invalid alias = %q, %#v", alias, status)
	}

	callHostedAlias = func(context.Context) (string, error) { return "", errors.New("ipc unavailable") }
	alias, status = AllocateHostedAlias(context.Background())
	if alias != "" || status.Status != AllocationFailed || status.Code != "machine_allocation_unavailable" || !status.Retryable {
		t.Fatalf("ipc failure = %q, %#v", alias, status)
	}
}

func TestValidHostedAlias(t *testing.T) {
	for _, alias := range []string{"k7m2x9b4", "00000000", "abcdefgh"} {
		if !validHostedAlias(alias) {
			t.Fatalf("valid alias rejected: %q", alias)
		}
	}
	for _, alias := range []string{"", "k7m2x9b", "k7m2x9b44", "K7M2X9B4", "k7m2-9b4", "k7m2x9b_", "kkkkkkkk\n"} {
		if validHostedAlias(alias) {
			t.Fatalf("invalid alias accepted: %q", alias)
		}
	}
}

func TestInitialServerConfigurationRestoresBlockedEnvironmentSession(t *testing.T) {
	store := NewStore(filepath.Join(t.TempDir(), "config.json"))
	if err := store.Save("https://soha.example.com", true); err != nil {
		t.Fatal(err)
	}
	t.Setenv("SOHA_SERVER_URL", "https://soha.example.com")
	config := InitialServer(context.Background(), store, "", "")
	if config.ServerURL != "https://soha.example.com" || !config.Locked || config.Source != "environment" || !config.CredentialsBlocked {
		t.Fatalf("environment session state = %#v", config)
	}

	t.Setenv("SOHA_SERVER_URL", "https://other.example.com")
	config = InitialServer(context.Background(), store, "", "")
	if config.CredentialsBlocked {
		t.Fatal("blocked state from another server was reused")
	}
}
