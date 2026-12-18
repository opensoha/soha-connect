//go:build !windows

package endpointservice

import (
	"errors"
	"os"
)

func syncNativeJournalDirectory(path string) error {
	f, e := os.Open(path)
	if e != nil {
		return e
	}
	return errors.Join(f.Sync(), f.Close())
}
