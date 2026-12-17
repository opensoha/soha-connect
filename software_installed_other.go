//go:build server || ios || android || (!darwin && !windows && !linux)

package main

import "context"

func discoverInstalledSoftware(context.Context) installedSoftwareVersions {
	return nil
}
