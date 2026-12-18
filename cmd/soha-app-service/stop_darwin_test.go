package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

func TestWaitForDarwinStop(t *testing.T) {
	path := filepath.Join(t.TempDir(), "service.sock.lock")
	if err := waitForDarwinStop(t.Context(), path); err != nil {
		t.Fatal(err)
	}
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := f.Close(); err != nil {
			t.Error(err)
		}
	}()
	if err := unix.Flock(int(f.Fd()), unix.LOCK_EX|unix.LOCK_NB); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
	defer cancel()
	if err := waitForDarwinStop(ctx, path); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("accepted active listener: %v", err)
	}
	if err := unix.Flock(int(f.Fd()), unix.LOCK_UN); err != nil {
		t.Fatal(err)
	}
	if err := waitForDarwinStop(t.Context(), path); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(path, path+".link"); err != nil {
		t.Fatal(err)
	}
	if err := waitForDarwinStop(t.Context(), path+".link"); err == nil {
		t.Fatal("followed lock symlink")
	}
}
