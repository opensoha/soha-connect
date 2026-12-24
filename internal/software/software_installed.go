package software

import (
	"context"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
)

type compatibleSoftware struct {
	item     Item
	artifact Artifact
}

func latestCompatibleSoftware(items []Item, platform, arch string) []compatibleSoftware {
	type versionGroup struct {
		softwareID    string
		opaqueVersion string
	}
	positions := make(map[versionGroup]int, len(items))
	selected := make([]compatibleSoftware, 0, len(items))
	for _, item := range items {
		artifact, ok := matchingArtifact(item, platform, arch)
		if !ok {
			continue
		}
		candidate := compatibleSoftware{item: item, artifact: artifact}
		if item.SoftwareID == "" {
			selected = append(selected, candidate)
			continue
		}
		key := versionGroup{softwareID: item.SoftwareID}
		if _, ordered := numericSoftwareVersion(item.Version); !ordered {
			key.opaqueVersion = item.Version
		}
		if position, exists := positions[key]; exists {
			if order, ok := compareSoftwareVersions(item.Version, selected[position].item.Version); ok && order > 0 {
				selected[position] = candidate
			}
			continue
		}
		positions[key] = len(selected)
		selected = append(selected, candidate)
	}
	return selected
}

type InstalledKey struct {
	name      string
	publisher string
}

type InstalledVersions map[InstalledKey]string

func (inventory InstalledVersions) record(key InstalledKey, version string) {
	version = strings.TrimSpace(version)
	if key.name == "" || version == "" || len(version) > 64 || strings.IndexFunc(version, unicode.IsControl) >= 0 {
		return
	}
	if previous, exists := inventory[key]; exists && previous != version {
		// Multiple installations reporting different versions leave the current version ambiguous.
		inventory[key] = ""
		return
	}
	inventory[key] = version
}

func (inventory InstalledVersions) excludeAmbiguousPackages(packages []compatibleSoftware) {
	owners := make(map[InstalledKey]string)
	for _, pkg := range packages {
		key := InstallationKey(pkg.item, pkg.artifact)
		if inventory[key] == "" {
			continue
		}
		id := pkg.item.SoftwareID
		if id == "" {
			id = pkg.item.ID
		}
		if other, seen := owners[key]; seen && other != id {
			delete(inventory, key)
		} else {
			owners[key] = id
		}
	}
}

func InstallationKey(item Item, artifact Artifact) InstalledKey {
	id := item.SoftwareID
	if id == "" {
		id = item.ID
	}
	switch artifact.Platform {
	case "darwin":
		if id == "soha-app" && normalizedSoftwareIdentity(item.Publisher) == "opensoha" {
			id = "com.opensoha.app"
		}
		if !strings.Contains(id, ".") || !validSoftwareID(id) {
			return InstalledKey{}
		}
		return InstalledKey{name: id}
	case "windows":
		switch strings.ToLower(filepath.Ext(artifact.FileName)) {
		case ".exe", ".msi":
			return windowsInstalledSoftwareKey(item.Name, item.Publisher)
		}
	case "linux":
		if strings.EqualFold(filepath.Ext(artifact.FileName), ".deb") && validSoftwareID(id) {
			return InstalledKey{name: id}
		}
	}
	return InstalledKey{}
}

func windowsInstalledSoftwareKey(name, publisher string) InstalledKey {
	name = normalizedSoftwareIdentity(name)
	publisher = normalizedSoftwareIdentity(publisher)
	if name == "" || publisher == "" {
		return InstalledKey{}
	}
	return InstalledKey{name: name, publisher: publisher}
}

func normalizedSoftwareIdentity(value string) string {
	return strings.ToLower(strings.TrimSpace(value))
}

func compareSoftwareVersions(a, b string) (int, bool) {
	if a != "" && a == b {
		return 0, true
	}
	left, leftOK := numericSoftwareVersion(a)
	right, rightOK := numericSoftwareVersion(b)
	if !leftOK || !rightOK {
		return 0, false
	}
	return slices.Compare(left[:], right[:]), true
}

func numericSoftwareVersion(version string) ([4]uint64, bool) {
	parts := strings.Split(strings.TrimPrefix(version, "v"), ".")
	var numeric [4]uint64
	if len(parts) > len(numeric) {
		return numeric, false
	}
	for index, part := range parts {
		if part == "" || strings.IndexFunc(part, func(r rune) bool { return r < '0' || r > '9' }) >= 0 {
			return numeric, false
		}
		value, err := strconv.ParseUint(part, 10, 64)
		if err != nil {
			return numeric, false
		}
		numeric[index] = value
	}
	return numeric, true
}

type Package struct {
	ID               string `json:"id"`
	SoftwareID       string `json:"softwareId,omitempty"`
	Name             string `json:"name"`
	Description      string `json:"description,omitempty"`
	Publisher        string `json:"publisher"`
	Category         string `json:"category,omitempty"`
	Version          string `json:"version"`
	Size             int64  `json:"size"`
	InstalledVersion string `json:"installedVersion,omitempty"`
	UpdateAvailable  *bool  `json:"updateAvailable,omitempty"`
}

func Packages(ctx context.Context, items []Item, discover func(context.Context) InstalledVersions) []Package {
	compatible := latestCompatibleSoftware(items, runtime.GOOS, runtime.GOARCH)
	var installed InstalledVersions
	if len(compatible) > 0 && discover != nil {
		ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
		installed = discover(ctx)
		cancel()
		installed.excludeAmbiguousPackages(compatible)
	}
	packages := make([]Package, 0, len(compatible))
	for _, selection := range compatible {
		item, artifact := selection.item, selection.artifact
		entry := Package{
			ID:          item.ID,
			SoftwareID:  item.SoftwareID,
			Name:        item.Name,
			Description: item.Description,
			Publisher:   item.Publisher,
			Category:    item.Category,
			Version:     item.Version,
			Size:        artifact.Size,
		}
		entry.InstalledVersion = installed[InstallationKey(item, artifact)]
		if entry.InstalledVersion != "" {
			if order, comparable := compareSoftwareVersions(item.Version, entry.InstalledVersion); comparable {
				available := order > 0
				entry.UpdateAvailable = &available
			}
		}
		packages = append(packages, entry)
	}
	return packages
}
