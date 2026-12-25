package privatefile

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestCreateTempAndWriteFileAtomic(t *testing.T) {
	file, err := CreateTemp("", "soha-private-*.tmp", 0o600)
	if err != nil {
		t.Fatal(err)
	}
	name := file.Name()
	t.Cleanup(func() { _ = os.Remove(name) })
	if filepath.Dir(name) != filepath.Clean(os.TempDir()) {
		t.Fatalf("expected temp dir %q, got %q", os.TempDir(), filepath.Dir(name))
	}
	if _, err := file.WriteString("secret"); err != nil {
		_ = file.Close()
		t.Fatal(err)
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(name)
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm()&0o077 != 0 {
			t.Fatalf("expected private permissions, got %o", info.Mode().Perm())
		}
	}
}
