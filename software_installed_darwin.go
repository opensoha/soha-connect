//go:build !server && !ios

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/opensoha/soha-connect/internal/cleanup"
)

func discoverInstalledSoftware(ctx context.Context) installedSoftwareVersions {
	directories := []string{"/Applications", "/Applications/Utilities"}
	if home, err := os.UserHomeDir(); err == nil {
		directories = append(directories, filepath.Join(home, "Applications"))
	}
	return discoverMacApplications(ctx, directories)
}

func discoverMacApplications(ctx context.Context, directories []string) installedSoftwareVersions {
	inventory := make(installedSoftwareVersions)
	for _, dir := range directories {
		root, err := os.OpenRoot(dir)
		if err != nil {
			continue
		}
		collectMacApplications(ctx, root, inventory)
		_ = root.Close()
		if ctx.Err() != nil {
			return nil
		}
	}
	return inventory
}

func collectMacApplications(ctx context.Context, root *os.Root, inventory installedSoftwareVersions) {
	entries, err := fs.ReadDir(root.FS(), ".")
	if err != nil {
		return
	}
	for _, entry := range entries {
		if ctx.Err() != nil {
			return
		}
		if !entry.IsDir() || !strings.EqualFold(filepath.Ext(entry.Name()), ".app") {
			continue
		}
		id, version := macBundleVersion(ctx, root, filepath.Join(entry.Name(), "Contents", "Info.plist"))
		inventory.record(installedSoftwareKey{name: normalizedSoftwareIdentity(id)}, version)
	}
}

func macBundleVersion(ctx context.Context, root *os.Root, plistPath string) (string, string) {
	const maxInfoPlistSize = 1 << 20
	info, err := root.Lstat(plistPath)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxInfoPlistSize {
		return "", ""
	}
	file, err := root.OpenFile(plistPath, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return "", ""
	}
	defer cleanup.Close(file)
	if info, err := file.Stat(); err != nil || !info.Mode().IsRegular() || info.Size() > maxInfoPlistSize {
		return "", ""
	}
	plist, err := io.ReadAll(io.LimitReader(file, maxInfoPlistSize+1))
	if err != nil || len(plist) > maxInfoPlistSize {
		return "", ""
	}
	cmd := exec.CommandContext(ctx, "/usr/bin/plutil", "-convert", "json", "-o", "-", "--", "-")
	cmd.Stdin = bytes.NewReader(plist)
	data, err := cmd.Output()
	if err != nil {
		return "", ""
	}
	var bundle struct {
		ID      string `json:"CFBundleIdentifier"`
		Version string `json:"CFBundleShortVersionString"`
	}
	if err := json.Unmarshal(data, &bundle); err != nil {
		return "", ""
	}
	return bundle.ID, bundle.Version
}
