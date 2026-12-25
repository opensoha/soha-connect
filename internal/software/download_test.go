package software

import (
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestDownloadKeepsOriginalFileName(t *testing.T) {
	const payload = "installer content"
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(writer, payload)
	}))
	t.Cleanup(server.Close)

	for _, tc := range []struct {
		name     string
		fileName string
	}{
		{name: "normal", fileName: "tool.exe"},
		{name: "matches temporary name", fileName: ".DOWNLOAD.PART"},
		{name: "251 bytes", fileName: strings.Repeat("a", 247) + ".exe"},
		{name: "255 bytes", fileName: strings.Repeat("a", 251) + ".exe"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			artifact := Artifact{
				Platform: runtime.GOOS, Arch: runtime.GOARCH, URL: server.URL,
				SHA256: fmt.Sprintf("%x", sha256.Sum256([]byte(payload))), Size: int64(len(payload)),
				FileName: tc.fileName, TrustedSource: true,
			}
			item := Item{ID: "tool", Name: "Tool", Publisher: "OpenSoha", Version: "1.0.0", Artifacts: []Artifact{artifact}}
			if err := ValidateCatalog([]Item{item}); err != nil {
				t.Fatal(err)
			}
			path, err := Download(t.Context(), server.Client(), t.TempDir(), item, artifact, func(TaskState, int, string) {})
			if err != nil {
				t.Fatal(err)
			}
			if filepath.Base(path) != tc.fileName {
				t.Fatalf("downloaded file name = %q, want %q", filepath.Base(path), tc.fileName)
			}
			content, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			if string(content) != payload {
				t.Fatalf("downloaded content = %q", content)
			}
			entries, err := os.ReadDir(filepath.Dir(path))
			if err != nil {
				t.Fatal(err)
			}
			if len(entries) != 1 || entries[0].Name() != tc.fileName {
				t.Fatalf("expected only the original file name, got %v", entries)
			}
		})
	}
}
