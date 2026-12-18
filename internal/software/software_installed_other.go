//go:build server || ios || android || (!darwin && !windows && !linux)

package software

import "context"

func DiscoverInstalled(context.Context) InstalledVersions {
	return nil
}
