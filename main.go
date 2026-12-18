package main

import (
	"embed"
	"runtime/debug"
	"strings"

	"github.com/opensoha/soha-connect/internal/app"
)

const fallbackAppVersion = "0.2.0"

var (
	appBuildVersion    string
	hostedAllocatorURL string
	appUpdateMode      = "disabled"
	appUpdatePublicKey = ""
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed build/trayicon.png
var trayIcon []byte

func main() {
	app.Run(app.Build{
		Version:            resolvedAppVersion(),
		HostedAllocatorURL: hostedAllocatorURL,
		UpdateMode:         appUpdateMode,
		UpdatePublicKey:    appUpdatePublicKey,
		Assets:             assets,
		TrayIcon:           trayIcon,
	})
}

func resolvedAppVersion() string {
	if version := strings.TrimSpace(appBuildVersion); version != "" {
		return version
	}
	build, ok := debug.ReadBuildInfo()
	if ok && build.Main.Version != "" && build.Main.Version != "(devel)" {
		return build.Main.Version
	}
	return fallbackAppVersion
}
