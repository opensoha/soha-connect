//go:build !windows

package main

import (
	"errors"
	"os"
)

func replaceFile(source string, target string) error {
	return os.Rename(source, target)
}

func publishFile(source string, target string) error {
	return os.Link(source, target)
}

func syncDirectory(path string) error {
	directory, err := os.Open(path)
	if err != nil {
		return err
	}
	return errors.Join(directory.Sync(), directory.Close())
}
