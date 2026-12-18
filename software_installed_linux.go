//go:build !server && !android

package main

import (
	"bufio"
	"context"
	"io"
	"os"
	"runtime"
	"strings"

	"github.com/opensoha/soha-connect/internal/cleanup"
)

func discoverInstalledSoftware(ctx context.Context) installedSoftwareVersions {
	file, err := os.Open("/var/lib/dpkg/status")
	if err != nil {
		return nil
	}
	defer cleanup.Close(file)
	return readDebianInstalledSoftware(ctx, file, runtime.GOARCH)
}

func readDebianInstalledSoftware(ctx context.Context, file io.Reader, arch string) installedSoftwareVersions {
	switch arch {
	case "arm":
		arch = "armhf"
	case "ppc64le":
		arch = "ppc64el"
	case "386":
		arch = "i386"
	}

	inventory := make(installedSoftwareVersions)
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 4096), 1<<20)
	var name, version, architecture string
	var installed bool
	record := func() {
		if installed && (architecture == arch || architecture == "all") {
			inventory.record(installedSoftwareKey{name: name}, version)
		}
	}
	for scanner.Scan() {
		if ctx.Err() != nil {
			return nil
		}
		line := scanner.Text()
		if line == "" {
			record()
			name, version, architecture, installed = "", "", "", false
			continue
		}
		key, value, found := strings.Cut(line, ": ")
		if !found {
			continue
		}
		switch key {
		case "Package":
			name = value
		case "Version":
			version = value
		case "Architecture":
			architecture = value
		case "Status":
			parts := strings.Fields(value)
			installed = len(parts) == 3 && parts[1] == "ok" && parts[2] == "installed"
		}
	}
	if scanner.Err() != nil || ctx.Err() != nil {
		return nil
	}
	record()
	return inventory
}
