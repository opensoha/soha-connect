package main

import (
	"context"
	"embed"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strings"
	"time"

	"github.com/opensoha/soha-connect/internal/cleanup"
	appconfig "github.com/opensoha/soha-connect/internal/config"
	"github.com/opensoha/soha-connect/internal/endpointservice"
	"github.com/opensoha/soha-connect/internal/inventory"
	"github.com/opensoha/soha-connect/internal/logging"
	"github.com/opensoha/soha-connect/internal/software"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

const fallbackAppVersion = "0.2.0"

var appBuildVersion string
var hostedAllocatorURL string

var (
	appUpdateMode      = "disabled"
	appUpdatePublicKey = ""
)

//go:embed all:frontend/dist
var assets embed.FS

//go:embed build/trayicon.png
var trayIcon []byte

func main() {
	if err := validateTask112Demo(); err != nil {
		logging.Log.Error("demo configuration invalid", "error", err)
		os.Exit(1)
	}
	instance, err := loadPlatformAppInstance()
	if err != nil {
		logging.Log.Error("application paths unavailable", "component", "startup", "event", "app.paths.unavailable", "error", err, "error_type", logging.ErrorType(err))
		os.Exit(1)
	}
	mobile := runtime.GOOS == "ios" || runtime.GOOS == "android"
	configPath, logDirectory := instance.configPath, instance.logDirectory
	appVersion := resolvedAppVersion()
	logCloser, err := logging.Configure(logDirectory, appVersion)
	if err != nil {
		logging.Log.Warn("file logging unavailable", "component", "startup", "event", "app.logging.file_unavailable", "error", err, "error_type", logging.ErrorType(err))
	} else {
		defer cleanup.Close(logCloser)
	}
	logging.Log.Info("application started", "component", "startup", "event", "app.started", "platform", runtime.GOOS, "arch", runtime.GOARCH)
	config := appconfig.NewStore(configPath)
	configDir := appconfig.ExecutableDir()
	presetURL, presetErr := appconfig.LoadMachineServerPreset(configDir)
	if presetErr != nil && !os.IsNotExist(presetErr) {
		logging.Log.Warn("machine server preset ignored", "component", "startup", "event", "app.configuration.preset_ignored", "error", presetErr, "error_type", logging.ErrorType(presetErr))
	}
	allocatorURL, allocatorErr := appconfig.LoadHostedAllocatorConfiguration(configDir, hostedAllocatorURL)
	if allocatorErr != nil && !os.IsNotExist(allocatorErr) {
		logging.Log.Warn("hosted allocator configuration ignored", "component", "startup", "event", "app.configuration.allocator_ignored", "error", allocatorErr, "error_type", logging.ErrorType(allocatorErr))
	}
	allocationContext, cancelAllocation := context.WithTimeout(context.Background(), appconfig.AllocationTimeout)
	serverConfig := appconfig.InitialServer(allocationContext, config, presetURL, allocatorURL, nil)
	cancelAllocation()
	serverURL, locked, source, credentialsBlocked := serverConfig.ServerURL, serverConfig.Locked, serverConfig.Source, serverConfig.CredentialsBlocked
	deviceID, err := appconfig.LoadOrCreateDeviceID(filepath.Join(filepath.Dir(configPath), "device-id"))
	if err != nil {
		logging.Log.Error("device identity unavailable", "component", "startup", "event", "app.device.identity_unavailable", "error", err, "error_type", logging.ErrorType(err))
		os.Exit(1)
	}
	hostname, hostnameErr := os.Hostname()
	if hostnameErr != nil {
		logging.Log.Warn("device hostname unavailable", "component", "startup", "event", "app.device.hostname_unavailable", "error", hostnameErr, "error_type", logging.ErrorType(hostnameErr))
	}
	hostname = strings.TrimSpace(hostname)
	deviceType, reportedFacts := inventory.Collect(appVersion, time.Now())

	host, err := newAppHost(
		application.AssetFileServerFS(assets),
		serverURL,
		config,
		locked,
		source,
		AppInfo{
			Name:            appDisplayName,
			Version:         appVersion,
			Platform:        runtime.GOOS,
			Arch:            runtime.GOARCH,
			DeviceID:        deviceID,
			Hostname:        hostname,
			DeviceType:      deviceType,
			ReportedFacts:   &reportedFacts,
			LogDirectory:    logDirectory,
			UpdateSupported: false,
		},
		instance.keyring(platformSessionKeyring()),
	)
	if err != nil {
		logging.Log.Error("server configuration invalid", "component", "startup", "event", "app.server.configuration_invalid", "error", err, "error_type", logging.ErrorType(err))
		os.Exit(1)
	}
	host.credentialsBlocked.Store(credentialsBlocked)
	host.networkDisabled = instance.networkDisabled
	host.setServerResolution(serverConfig.PresetURL, serverConfig.HostedAllocatorURL, serverConfig.MachineAllocations, serverConfig.HostedAllocation)

	catalogPath := strings.TrimSpace(os.Getenv("SOHA_APP_SOFTWARE_CATALOG"))
	var catalog software.Catalog
	if catalogPath != "" {
		catalog = software.FileCatalog{Path: catalogPath}
	} else {
		catalog = activeServerSoftwareCatalog{host: host}
	}
	runtimeAPI := &appRuntime{
		networkDisabled:           instance.networkDisabled,
		version:                   appVersion,
		software:                  newSoftwareLibrary(host, catalog),
		networkCall:               endpointservice.CallIPC,
		networkMihomoCall:         endpointservice.CallMihomoIPC,
		networkAdmissionCall:      endpointservice.CallAdmissionIPC,
		networkAdmissionScopeCall: endpointservice.CallAdmissionUIScopeIPC,
		openAdmissionProfile:      openNativeAdmissionProfile,
		networkLinkStatus:         inventory.CollectLinkStatus,
	}
	runtimeAPI.software.downloadDir = instance.downloadDir
	runtimeAPI.deviceID = deviceID
	runtimeAPI.executableDir = configDir
	runtimeAPI.downloadDir = instance.downloadDir
	runtimeAPI.logDirectory = logDirectory
	runtimeAPI.networkDoctorFactory = func() networkDoctorRunner {
		return newNetworkDoctor(runtimeAPI, host)
	}
	if !mobile {
		host.setRuntimeAPI(wrapTask112Demo(runtimeAPI))
	}

	var window *application.WebviewWindow
	options := application.Options{
		Name:        instance.title,
		Description: "Soha Connect endpoint client",
		Assets: application.AssetOptions{
			Handler: host,
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: false,
		},
		Windows:                     application.WindowsOptions{WebviewUserDataPath: instance.webviewDir},
		DisableDefaultSignalHandler: runtime.GOOS == "ios",
	}
	if !mobile {
		options.SingleInstance = &application.SingleInstanceOptions{
			UniqueID: instance.id,
			OnSecondInstanceLaunch: func(application.SecondInstanceData) {
				logging.Log.Info("second application instance received", "component", "runtime", "event", "app.second_instance.received")
				if window == nil {
					return
				}
				activateMainWindow(window)
			},
		}
	}
	app := application.New(options)
	host.setOpenBrowserURL(platformOpenBrowser(app))
	if !mobile {
		runtimeAPI.software.openFile = app.Browser.OpenFile
		if err := configureAppUpdater(app.Context(), runtimeAPI, app.Updater, appUpdateMode, appUpdatePublicKey); err != nil {
			logging.Log.Warn("application updates are unavailable", "component", "updater", "event", "app.updater.unavailable", "error", err, "error_type", logging.ErrorType(err))
		}
		host.appInfo.UpdateSupported = runtimeAPI.updater != nil
		if runtimeAPI.updater != nil {
			host.appInfo.UpdateState = string(runtimeAPI.updater.State())
		}

		host.setOpenLogDirectory(func() error {
			if err := os.MkdirAll(logDirectory, 0o700); err != nil {
				return err
			}
			return app.Browser.OpenFile(logDirectory)
		})
	}
	macTitleBar := application.MacTitleBarHiddenInset
	macTitleBar.ToolbarStyle = application.MacToolbarStyleUnifiedCompact
	window = app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:                      instance.title,
		Width:                      960,
		Height:                     640,
		MinWidth:                   800,
		MinHeight:                  560,
		Frameless:                  customWindowControlsForPlatform(runtime.GOOS),
		DefaultContextMenuDisabled: true,
		DevToolsEnabled:            false,
		Mac: application.MacWindow{
			InvisibleTitleBarHeight: 40,
			Backdrop:                application.MacBackdropTranslucent,
			TitleBar:                macTitleBar,
		},
		BackgroundColour: application.NewRGB(247, 248, 250),
		URL:              "/",
	})
	if !mobile {
		host.windowControls = newMainWindowControls(window)
		lastMaximized := false
		notifyWindowState := func(_ *application.WindowEvent) {
			application.InvokeAsync(func() {
				maximized := window.IsMaximised()
				if maximized != lastMaximized {
					lastMaximized = maximized
					window.ExecJS(windowStateEventScript(maximized))
				}
			})
		}
		window.OnWindowEvent(events.Common.WindowMaximise, notifyWindowState)
		window.OnWindowEvent(events.Common.WindowUnMaximise, notifyWindowState)
		window.OnWindowEvent(events.Common.WindowRestore, notifyWindowState)
		window.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
			window.Hide()
			event.Cancel()
		})
		if runtime.GOOS == "darwin" {
			app.Event.RegisterApplicationEventHook(events.Mac.ApplicationShouldHandleReopen, func(event *application.ApplicationEvent) {
				activateMainWindow(window)
				event.Cancel()
			})
		}
		tray := configureSystemTray(app, window, trayIcon)
		host.setTrayStateUpdate(tray.Update)
	}
	if !instance.networkDisabled {
		app.OnShutdown(func() {
			if err := host.releaseNativeUIScope(runtimeAPI); err != nil {
				logging.Log.Warn("native UI scope release failed", "component", "network", "event", "app.shutdown.native_scope_failed", "error_type", logging.ErrorType(err))
			}
		})
		go endpointservice.RunNativeUIPresenceWithScope(app.Context(), host.nativeUIScopeSnapshot)
	}

	if err := app.Run(); err != nil {
		logging.Log.Error("application runtime stopped with an error", "component", "runtime", "event", "app.runtime.failed", "error", err, "error_type", logging.ErrorType(err))
		os.Exit(1)
	}
}

func activateMainWindow(window interface {
	Restore()
	Show() application.Window
	Focus()
}) {
	window.Restore()
	window.Show()
	window.Focus()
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
