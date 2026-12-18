package updater

import (
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"runtime"
	"strings"

	"github.com/opensoha/soha-connect/internal/appidentity"
	"github.com/wailsapp/wails/v3/pkg/updater"
)

func Configure(target *updater.Updater, version, appUpdateMode, appUpdatePublicKey string) (bool, error) {
	mode := updateBuildMode(strings.TrimSpace(appUpdateMode))
	if mode == "" || mode == updateModeDisabled {
		return false, nil
	}
	if mode != updateModeTest && mode != updateModeProduction {
		return false, fmt.Errorf("configure updater: unsupported build mode %q", mode)
	}
	publicKey, err := base64.StdEncoding.DecodeString(strings.TrimSpace(appUpdatePublicKey))
	if err != nil || len(publicKey) != ed25519.PublicKeySize {
		return false, errors.New("configure updater: Ed25519 public key is missing or invalid")
	}
	manifestURL := productionUpdateManifestURL
	if mode == updateModeTest {
		manifestURL = strings.TrimSpace(os.Getenv("SOHA_APP_UPDATE_MANIFEST_URL"))
		if err := validateTestUpdateURL(manifestURL); err != nil {
			return false, fmt.Errorf("configure updater: %w", err)
		}
	}
	executablePath, err := os.Executable()
	if err != nil {
		return false, fmt.Errorf("configure updater: resolve executable: %w", err)
	}
	provider, err := newSignedManifestProvider(signedManifestProviderConfig{
		Mode:                   mode,
		ManifestURL:            manifestURL,
		PublicKey:              ed25519.PublicKey(publicKey),
		ExecutablePath:         executablePath,
		WindowsInstallerFormat: installedWindowsUpdateFormat(executablePath),
	})
	if err != nil {
		return false, fmt.Errorf("configure updater: %w", err)
	}
	if err := target.Init(updater.Config{
		CurrentVersion: version,
		Providers:      []updater.Provider{provider},
		Platform:       runtime.GOOS,
		Arch:           runtime.GOARCH,
		Channel:        map[updateBuildMode]string{updateModeTest: "test", updateModeProduction: "stable"}[mode],
		Window: &updater.BuiltinWindow{Options: updater.WindowOptions{
			Title: appidentity.DisplayName + " 更新",
		}},
	}); err != nil {
		return false, fmt.Errorf("configure updater: %w", err)
	}
	return true, nil
}

func validateTestUpdateURL(raw string) error {
	parsed, err := url.Parse(raw)
	if err != nil || !parsed.IsAbs() || parsed.User != nil || parsed.Fragment != "" {
		return errors.New("test update manifest URL is invalid")
	}
	if parsed.Scheme == "https" {
		return nil
	}
	if parsed.Scheme != "http" {
		return errors.New("test update manifest URL must use HTTPS or loopback HTTP")
	}
	host := strings.ToLower(parsed.Hostname())
	if host == "localhost" {
		return nil
	}
	address := net.ParseIP(host)
	if address == nil || !address.IsLoopback() {
		return errors.New("test update manifest URL must use HTTPS or loopback HTTP")
	}
	return nil
}
