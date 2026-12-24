package bridge

import (
	"context"
	"net/http"
	"os"
	"strings"

	appconfig "github.com/opensoha/soha-connect/internal/config"
	"github.com/opensoha/soha-connect/internal/desktop"
	"github.com/opensoha/soha-connect/internal/endpointservice"
	"github.com/opensoha/soha-connect/internal/inventory"
	"github.com/opensoha/soha-connect/internal/logging"
	"github.com/opensoha/soha-connect/internal/software"
	"github.com/wailsapp/wails/v3/pkg/updater"
	"github.com/zalando/go-keyring"
)

type Options struct {
	Assets          http.Handler
	Config          *appconfig.Store
	Server          appconfig.Server
	Info            AppInfo
	Keyring         keyring.Keyring
	NetworkDisabled bool
	Mobile          bool
	ExecutableDir   string
	DownloadDir     string
}

func New(opts Options) (*Host, error) {
	host, err := newAppHost(opts.Assets, opts.Server.ServerURL, opts.Config, opts.Server.Locked, opts.Server.Source, opts.Info, opts.Keyring)
	if err != nil {
		return nil, err
	}
	host.credentialsBlocked.Store(opts.Server.CredentialsBlocked)
	host.networkDisabled = opts.NetworkDisabled
	host.setServerResolution(opts.Server.PresetURL, opts.Server.HostedAllocatorURL, opts.Server.MachineAllocations, opts.Server.HostedAllocation)

	catalogPath := strings.TrimSpace(os.Getenv("SOHA_APP_SOFTWARE_CATALOG"))
	var catalog software.Catalog
	if catalogPath != "" {
		catalog = software.FileCatalog{Path: catalogPath}
	} else {
		catalog = activeServerSoftwareCatalog{host: host}
	}
	runtimeAPI := &appRuntime{
		networkDisabled:           opts.NetworkDisabled,
		version:                   opts.Info.Version,
		deviceID:                  opts.Info.DeviceID,
		executableDir:             opts.ExecutableDir,
		downloadDir:               opts.DownloadDir,
		logDirectory:              opts.Info.LogDirectory,
		software:                  newSoftwareLibrary(host, catalog),
		networkCall:               endpointservice.CallIPC,
		networkMihomoCall:         endpointservice.CallMihomoIPC,
		networkAdmissionCall:      endpointservice.CallAdmissionIPC,
		networkAdmissionScopeCall: endpointservice.CallAdmissionUIScopeIPC,
		openAdmissionProfile:      openNativeAdmissionProfile,
		networkLinkStatus:         inventory.CollectLinkStatus,
	}
	runtimeAPI.software.downloadDir = opts.DownloadDir
	runtimeAPI.networkDoctorFactory = func() networkDoctorRunner {
		return newNetworkDoctor(runtimeAPI, host)
	}
	if !opts.Mobile {
		host.setRuntimeAPI(wrapTask112Demo(runtimeAPI))
	}

	host.nativeRuntime = runtimeAPI
	return host, nil
}

func (host *Host) BindDesktop(ctx context.Context, openFile func(string) error, target *updater.Updater, mode, key string) {
	runtimeAPI := host.nativeRuntime
	runtimeAPI.software.openFile = openFile
	if err := configureAppUpdater(ctx, runtimeAPI, target, mode, key); err != nil {
		logging.Log.Warn("application updates are unavailable", "component", "updater", "event", "app.updater.unavailable", "error", err, "error_type", logging.ErrorType(err))
	}
	host.appInfo.UpdateSupported = runtimeAPI.updater != nil
	if runtimeAPI.updater != nil {
		host.appInfo.UpdateState = string(runtimeAPI.updater.State())
	}
}

func (host *Host) BindWindow(controls desktop.WindowControls, update func(desktop.TrayState)) {
	host.windowControls = controls
	host.setTrayStateUpdate(update)
}

func (host *Host) BindGlobalShortcut(controller *desktop.GlobalShortcutController) {
	host.setGlobalShortcut(controller)
}
