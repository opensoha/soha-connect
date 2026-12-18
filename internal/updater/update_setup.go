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
	"strconv"
	"strings"

	"github.com/opensoha/soha-connect/internal/appidentity"
	"github.com/wailsapp/wails/v3/pkg/updater"
)

func Configure(target *updater.Updater, version, appUpdateMode, appUpdatePublicKey string) (bool, error) {
	mode := updateBuildMode(strings.TrimSpace(appUpdateMode))
	if mode == "" || mode == updateModeDisabled {
		return false, nil
	}
	channel := mode.channel()
	if channel == "" {
		return false, fmt.Errorf("configure updater: unsupported build mode %q", mode)
	}
	publicKey, err := base64.StdEncoding.DecodeString(strings.TrimSpace(appUpdatePublicKey))
	if err != nil || len(publicKey) != ed25519.PublicKeySize {
		return false, errors.New("configure updater: Ed25519 public key is missing or invalid")
	}
	manifestURL := productionUpdateManifestURL
	if mode == updateModeTest {
		manifestURL = strings.TrimSpace(os.Getenv("SOHA_APP_UPDATE_MANIFEST_URL"))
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
		Channel:        channel,
		Window: &updater.BuiltinWindow{Options: updater.WindowOptions{
			Title: appidentity.DisplayName + " 更新",
		}},
	}); err != nil {
		return false, fmt.Errorf("configure updater: %w", err)
	}
	return true, nil
}

func parseManifestURL(raw string) (*url.URL, error) {
	parsed, err := url.Parse(raw)
	if err != nil || !parsed.IsAbs() || parsed.Hostname() == "" || parsed.User != nil || parsed.Fragment != "" || strings.HasSuffix(parsed.Host, ":") {
		return nil, errors.New("update manifest URL is invalid")
	}
	if port := parsed.Port(); port != "" {
		n, err := strconv.ParseUint(port, 10, 16)
		if err != nil || n == 0 {
			return nil, errors.New("update manifest port is invalid")
		}
	}
	if parsed.Scheme == "https" {
		return parsed, nil
	}
	host := strings.ToLower(parsed.Hostname())
	if parsed.Scheme == "http" && (host == "localhost" || net.ParseIP(host).IsLoopback()) {
		return parsed, nil
	}
	return nil, errors.New("update manifest URL must use HTTPS or loopback HTTP")
}
