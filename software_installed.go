package main

import (
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"unicode"
)

type compatibleSoftware struct {
	item     softwareCatalogItem
	artifact softwareArtifact
}

func latestCompatibleSoftware(items []softwareCatalogItem, platform, arch string) []compatibleSoftware {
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

type installedSoftwareKey struct {
	name      string
	publisher string
}

type installedSoftwareVersions map[installedSoftwareKey]string

func (inventory installedSoftwareVersions) record(key installedSoftwareKey, version string) {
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

func (inventory installedSoftwareVersions) excludeAmbiguousPackages(packages []compatibleSoftware) {
	owners := make(map[installedSoftwareKey]string)
	for _, pkg := range packages {
		key := installationKey(pkg.item, pkg.artifact)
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

func installationKey(item softwareCatalogItem, artifact softwareArtifact) installedSoftwareKey {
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
			return installedSoftwareKey{}
		}
		return installedSoftwareKey{name: id}
	case "windows":
		switch strings.ToLower(filepath.Ext(artifact.FileName)) {
		case ".exe", ".msi":
			return windowsInstalledSoftwareKey(item.Name, item.Publisher)
		}
	case "linux":
		if strings.EqualFold(filepath.Ext(artifact.FileName), ".deb") && validSoftwareID(id) {
			return installedSoftwareKey{name: id}
		}
	}
	return installedSoftwareKey{}
}

func windowsInstalledSoftwareKey(name, publisher string) installedSoftwareKey {
	name = normalizedSoftwareIdentity(name)
	publisher = normalizedSoftwareIdentity(publisher)
	if name == "" || publisher == "" {
		return installedSoftwareKey{}
	}
	return installedSoftwareKey{name: name, publisher: publisher}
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
