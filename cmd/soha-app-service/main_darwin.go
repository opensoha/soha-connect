//go:build darwin

package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/opensoha/soha-connect/internal/endpointservice"
	"golang.org/x/sys/unix"
)

var serviceVersion string

func resolvedVersion() string {
	if serviceVersion != "" {
		return serviceVersion
	}
	return "0.2.0"
}
func main() {
	if err := runDarwin(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func runDarwin(args []string) error {
	if len(args) == 1 && args[0] == "version" {
		return json.NewEncoder(os.Stdout).Encode(map[string]string{"name": "soha-app-service", "version": resolvedVersion()})
	}
	action := "run"
	if len(args) == 1 {
		action = args[0]
	}
	if len(args) > 1 || action != "run" && action != "run-managed" && action != "verify-config" && action != "wait-ready" && action != "wait-stopped" {
		return errors.New("usage: soha-app-service [run|run-managed|verify-config|wait-stopped|wait-ready|version]")
	}
	if os.Geteuid() != 0 {
		return errors.New("run the macOS network service using its installed launch daemon")
	}
	if action == "wait-stopped" {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		return waitForDarwinStop(ctx, endpointservice.DarwinSocketPath+".lock")
	}
	path := filepath.Join(endpointservice.DarwinStateDirectory, "service.json")
	if action == "run-managed" {
		return runDarwinManaged(path)
	}
	config, err := loadDarwinLegacyConfig(path)
	if err != nil {
		return err
	}
	switch action {
	case "verify-config":
		if _, _, err := config.ControlHTTPClient(); err != nil {
			return err
		}
		_, err := config.IngestHTTPClient()
		return err
	case "wait-ready":
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		return waitForDarwinService(ctx, config)
	}
	runtime, err := newEndpointRuntime(path, resolvedVersion(), slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if err != nil {
		return err
	}
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer cancel()
	return runtime.Run(ctx)
}

func loadDarwinLegacyConfig(path string) (endpointservice.Config, error) {
	if err := validateDarwinPath(path); err != nil {
		return endpointservice.Config{}, err
	}
	config, err := endpointservice.LoadConfig(path)
	if err != nil {
		return endpointservice.Config{}, err
	}
	if config.AllowedUserUID == nil || config.AllowedUserSID != "" || config.StateDirectory != endpointservice.DarwinStateDirectory {
		return endpointservice.Config{}, errors.New("macOS service requires an explicit user UID and the fixed protected state directory")
	}
	for _, path := range []string{config.ControlCAFile, config.ControlCertFile, config.ControlKeyFile, config.IngestCAFile, config.IngestCertFile, config.IngestKeyFile, config.MihomoControllerSecretFile} {
		if path != "" {
			if err := validateDarwinPath(path); err != nil {
				return endpointservice.Config{}, err
			}
		}
	}
	if config.EnrollmentTokenFile != "" {
		if _, err := os.Lstat(config.EnrollmentTokenFile); err == nil {
			if err := validateDarwinPath(config.EnrollmentTokenFile); err != nil {
				return endpointservice.Config{}, err
			}
		} else if !errors.Is(err, os.ErrNotExist) {
			return endpointservice.Config{}, err
		}
	}
	return config, nil
}

// launchctl can remove the job before its IPC listener releases the exclusive lock.
func waitForDarwinStop(ctx context.Context, path string) error {
	fd, err := unix.Open(path, unix.O_RDWR|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer func() { _ = unix.Close(fd) }()
	retry := time.NewTicker(100 * time.Millisecond)
	defer retry.Stop()
	for {
		if err := unix.Flock(fd, unix.LOCK_EX|unix.LOCK_NB); !errors.Is(err, unix.EWOULDBLOCK) {
			return err
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("previous network service still owns its IPC lock: %w", ctx.Err())
		case <-retry.C:
		}
	}
}

func waitForDarwinService(ctx context.Context, config endpointservice.Config) error {
	retry := time.NewTicker(time.Second)
	defer retry.Stop()
	for {
		probeCtx, stop := context.WithTimeout(ctx, time.Second)
		status, err := endpointservice.CallIPC(probeCtx, "status", nil)
		stop()
		if err == nil && status.RuntimeID == config.RuntimeID && status.DeviceID == config.DeviceID {
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("network service did not become ready: %w", ctx.Err())
		case <-retry.C:
		}
	}
}

func runDarwinManaged(legacyConfig string) error {
	for _, legacy := range []string{legacyConfig, "/Library/LaunchDaemons/com.opensoha.network-service.plist"} {
		if _, err := os.Lstat(legacy); !errors.Is(err, os.ErrNotExist) {
			return errors.New("existing administrator-provisioned macOS network service requires explicit migration")
		}
	}
	directory := filepath.Join("/private"+endpointservice.DarwinStateDirectory, "managed")
	if err := endpointservice.UnixManagedState(directory); err != nil {
		return err
	}
	console, err := os.Stat("/dev/console")
	if err != nil {
		return err
	}
	stat, ok := console.Sys().(*syscall.Stat_t)
	if !ok {
		return errors.New("macOS console owner is unavailable")
	}
	uid, err := endpointservice.UnixManagedDesktopUID(directory, 0)
	needsOwner := errors.Is(err, os.ErrNotExist)
	if needsOwner {
		uid = stat.Uid
	}
	if err != nil && !needsOwner || uid == 0 {
		return fmt.Errorf("macOS managed service is waiting for an eligible console owner: %w", err)
	}
	service, err := endpointservice.NewDarwinOnboardingService(directory, resolvedVersion(), hostedAllocatorURL, uid)
	if err != nil {
		return err
	}
	if needsOwner {
		if _, err := endpointservice.UnixManagedDesktopUID(directory, uid); err != nil {
			return err
		}
	}
	return runUnixEndpointOnboarding(service, uid, endpointservice.NewUnixEndpointDisable(service, uid))
}

// Resolve only Apple's /var alias; reject symlinks and writable parents below it.
func validateDarwinPath(path string) error {
	if !filepath.IsAbs(path) {
		return errors.New("macOS service files must be in its protected state directory")
	}
	path = filepath.Clean(path)
	if filepath.Dir(path) != endpointservice.DarwinStateDirectory {
		return errors.New("macOS service files must be in its protected state directory")
	}
	actual := "/private" + path
	for current := actual; current != "/"; current = filepath.Dir(current) {
		info, err := os.Lstat(current)
		if err != nil {
			return err
		}
		stat, ok := info.Sys().(*syscall.Stat_t)
		if !ok || stat.Uid != 0 || info.Mode()&os.ModeSymlink != 0 || info.Mode().Perm()&0o022 != 0 {
			return fmt.Errorf("unsafe macOS service path: %s", current)
		}
		if current == actual && !info.Mode().IsRegular() {
			return errors.New("macOS service file is not regular")
		}
	}
	return nil
}
func newPlatformSystem(endpointservice.Config) (*endpointservice.DarwinSystem, error) {
	return endpointservice.NewDarwinSystem()
}
