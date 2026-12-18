//go:build !windows

package privatefile

import (
	"errors"
	"os"
)

func Replace(source string, target string) error {
	return os.Rename(source, target)
}

func Publish(source string, target string) error {
	return os.Link(source, target)
}

func SyncDirectory(path string) error {
	directory, err := os.Open(path)
	if err != nil {
		return err
	}
	return errors.Join(directory.Sync(), directory.Close())
}
