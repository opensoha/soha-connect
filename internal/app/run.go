package app

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"time"

	"github.com/opensoha/soha-connect/internal/bridge"
	"github.com/opensoha/soha-connect/internal/cleanup"
	appconfig "github.com/opensoha/soha-connect/internal/config"
	"github.com/opensoha/soha-connect/internal/desktop"
	"github.com/opensoha/soha-connect/internal/endpointservice"
	"github.com/opensoha/soha-connect/internal/inventory"
	"github.com/opensoha/soha-connect/internal/logging"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

type Build struct {
	Version            string
	HostedAllocatorURL string
	UpdateMode         string
	UpdatePublicKey    string
	Assets             fs.FS
	TrayIcon           []byte
}

func Run(build Build) {
	if err := bridge.ValidateDemo(); err != nil {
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
	appVersion := build.Version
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
	allocatorURL, allocatorErr := appconfig.LoadHostedAllocatorConfiguration(configDir, build.HostedAllocatorURL)
	if allocatorErr != nil && !os.IsNotExist(allocatorErr) {
		logging.Log.Warn("hosted allocator configuration ignored", "component", "startup", "event", "app.configuration.allocator_ignored", "error", allocatorErr, "error_type", logging.ErrorType(allocatorErr))
	}
	allocationContext, cancelAllocation := context.WithTimeout(context.Background(), appconfig.AllocationTimeout)
	serverConfig := appconfig.InitialServer(allocationContext, config, presetURL, allocatorURL, nil)
	cancelAllocation()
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

	host, err := bridge.New(bridge.Options{
		Assets: application.AssetFileServerFS(build.Assets),
		Config: config,
		Server: serverConfig,
		Info: bridge.AppInfo{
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
		Keyring:         instance.keyring(platformSessionKeyring()),
		NetworkDisabled: instance.networkDisabled,
		Mobile:          mobile,
		ExecutableDir:   configDir,
		DownloadDir:     instance.downloadDir,
	})
	if err != nil {
		logging.Log.Error("server configuration invalid", "component", "startup", "event", "app.server.configuration_invalid", "error", err, "error_type", logging.ErrorType(err))
		os.Exit(1)
	}
	var window atomic.Pointer[application.WebviewWindow]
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
				w := window.Load()
				if w == nil {
					return
				}
				desktop.ActivateMainWindow(w)
			},
		}
	}
	app := application.New(options)
	if !mobile {
		app.Event.OnApplicationEvent(events.Common.ApplicationLaunchedWithUrl, func(_ *application.ApplicationEvent) {
			logging.Log.Info("application opened with url", "component", "runtime", "event", "app.url.received")
			w := window.Load()
			if w == nil {
				return
			}
			application.InvokeAsync(func() {
				desktop.ActivateMainWindow(w)
			})
		})
	}
	host.SetOpenBrowserURL(platformOpenBrowser(app))
	if !mobile {
		host.BindDesktop(app.Context(), app.Browser.OpenFile, app.Updater, build.UpdateMode, build.UpdatePublicKey)
		host.SetOpenLogDirectory(func() error {
			if err := os.MkdirAll(logDirectory, 0o700); err != nil {
				return err
			}
			return app.Browser.OpenFile(logDirectory)
		})
	}
	mainWindow := desktop.NewWindow(app, instance.title, mobile)
	window.Store(mainWindow)
	if !mobile {
		tray := desktop.ConfigureTray(app, mainWindow, build.TrayIcon)
		host.BindWindow(desktop.NewWindowControls(mainWindow), tray.Update)
		// Defer initial shortcut registration until the frontend runs after app.Run()
		// so Wails does not silently swallow pre-start conflicts inside m.pending.
		globalShortcut := desktop.ConfigureGlobalShortcut(app, mainWindow, "")
		host.BindGlobalShortcut(globalShortcut)
	}
	if !instance.networkDisabled {
		app.OnShutdown(func() {
			if err := host.ReleaseNativeUIScope(); err != nil {
				logging.Log.Warn("native UI scope release failed", "component", "network", "event", "app.shutdown.native_scope_failed", "error_type", logging.ErrorType(err))
			}
		})
		go endpointservice.RunNativeUIPresenceWithScope(app.Context(), host.NativeUIScopeSnapshot)
	}

	reporter := newInventoryReporter(inventoryReporterOptions{
		Collect: func(now time.Time) (string, inventory.DeviceFacts) {
			return inventory.Collect(appVersion, now)
		},
		Report: func(_ context.Context, report inventoryReport) error {
			host.UpdateReportedFacts(report.DeviceType, report.Facts)
			return nil
		},
		ReportInterval: defaultInventoryReportInterval,
		CheckInterval:  defaultInventoryCheckInterval,
	})
	reporter.seed(reportedFacts, reportedFacts.CollectedAt)
	go reporter.run(app.Context())

	if err := app.Run(); err != nil {
		logging.Log.Error("application runtime stopped with an error", "component", "runtime", "event", "app.runtime.failed", "error", err, "error_type", logging.ErrorType(err))
		os.Exit(1)
	}
}
