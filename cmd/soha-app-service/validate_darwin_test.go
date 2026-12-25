//go:build darwin

package main

import (
	"path/filepath"
	"testing"

	"github.com/opensoha/soha-connect/internal/endpointservice"
)

func TestValidateDarwinPathRejectsTraversalAndOutsidePaths(t *testing.T) {
	for _, bad := range []string{
		"relative/path",
		"/tmp/soha-test-file",
		endpointservice.DarwinStateDirectory + "/sub/../file",
		filepath.Join(endpointservice.DarwinStateDirectory, "nested", "file"),
	} {
		if err := validateDarwinPath(bad); err == nil {
			t.Fatalf("expected validateDarwinPath(%q) to fail", bad)
		}
	}
}
