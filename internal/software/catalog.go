package software

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/opensoha/soha-connect/internal/cleanup"
	appconfig "github.com/opensoha/soha-connect/internal/config"
)

const maxSoftwarePackageSize int64 = 4 << 30

type Artifact struct {
	Platform      string `json:"platform"`
	Arch          string `json:"arch"`
	URL           string `json:"url"`
	SHA256        string `json:"sha256"`
	FileName      string `json:"fileName"`
	Size          int64  `json:"size"`
	Authorization string `json:"-"`
	TrustedSource bool   `json:"-"`
}

type Item struct {
	ID          string     `json:"id"`
	SoftwareID  string     `json:"softwareId,omitempty"`
	Name        string     `json:"name"`
	Description string     `json:"description,omitempty"`
	Publisher   string     `json:"publisher"`
	Category    string     `json:"category,omitempty"`
	Version     string     `json:"version"`
	Artifacts   []Artifact `json:"artifacts"`
}

type Catalog interface {
	List(context.Context, string) ([]Item, error)
}

type FileCatalog struct {
	Path string
}

func (catalog FileCatalog) List(ctx context.Context, _ string) ([]Item, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if catalog.Path == "" {
		return []Item{}, nil
	}
	file, err := os.Open(catalog.Path)
	if err != nil {
		return nil, fmt.Errorf("open catalog: %w", err)
	}
	defer cleanup.Close(file)
	info, err := file.Stat()
	if err != nil {
		return nil, fmt.Errorf("stat catalog: %w", err)
	}
	if info.Size() > 2<<20 {
		return nil, errors.New("catalog exceeds 2 MiB")
	}

	var document struct {
		Items []Item `json:"items"`
	}
	decoder := json.NewDecoder(io.LimitReader(file, 2<<20))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&document); err != nil {
		return nil, fmt.Errorf("decode catalog: %w", err)
	}
	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		return nil, errors.New("decode catalog: trailing content")
	}
	return document.Items, nil
}

type ServerCatalog struct {
	baseURL *url.URL
	client  *http.Client
}

type ServerPackage struct {
	ID          string `json:"id"`
	SoftwareID  string `json:"softwareId"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Publisher   string `json:"publisher"`
	Category    string `json:"category"`
	Version     string `json:"version"`
	Platform    string `json:"platform"`
	Arch        string `json:"arch"`
	FileName    string `json:"fileName"`
	SizeBytes   int64  `json:"sizeBytes"`
	SHA256      string `json:"sha256"`
}

func NewServerCatalog(rawServerURL string) (*ServerCatalog, error) {
	normalized, err := appconfig.NormalizeServerURL(rawServerURL)
	if err != nil {
		return nil, err
	}
	baseURL, err := url.Parse(normalized)
	if err != nil {
		return nil, err
	}
	return &ServerCatalog{
		baseURL: baseURL,
		client: &http.Client{
			Timeout:       30 * time.Second,
			CheckRedirect: CheckRedirect,
		},
	}, nil
}

func (catalog *ServerCatalog) List(ctx context.Context, authorization string) ([]Item, error) {
	const maxPages = 50
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	items := make([]Item, 0)
	seen := make(map[string]bool)
	cursor := ""
	for range maxPages {
		page, next, err := catalog.listPage(ctx, authorization, cursor)
		if err != nil {
			return nil, err
		}
		if err := ValidateCatalog(page); err != nil {
			return nil, err
		}
		items = append(items, page...)
		if next == "" {
			return items, nil
		}
		if len(next) > 256 || seen[next] {
			return nil, errors.New("invalid server software catalog cursor")
		}
		seen[next] = true
		cursor = next
	}
	return nil, errors.New("server software catalog exceeds page limit")
}

type UpstreamStatusError struct {
	StatusCode int
}

func (e *UpstreamStatusError) Error() string {
	return fmt.Sprintf("load server software catalog: unexpected status %d", e.StatusCode)
}

func (catalog *ServerCatalog) listPage(ctx context.Context, authorization, cursor string) ([]Item, string, error) {
	endpoint := catalog.resolve("/api/v1/software/packages")
	query := endpoint.Query()
	query.Set("platform", runtime.GOOS)
	query.Set("arch", runtime.GOARCH)
	query.Set("limit", "200")
	if cursor != "" {
		query.Set("cursor", cursor)
	}
	endpoint.RawQuery = query.Encode()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint.String(), nil)
	if err != nil {
		return nil, "", err
	}
	if authorization != "" {
		request.Header.Set("Authorization", authorization)
	}
	response, err := catalog.client.Do(request)
	if err != nil {
		return nil, "", fmt.Errorf("load server software catalog: %w", err)
	}
	defer cleanup.Close(response.Body)
	if response.StatusCode != http.StatusOK {
		return nil, "", &UpstreamStatusError{StatusCode: response.StatusCode}
	}
	var document struct {
		Items      []ServerPackage `json:"items"`
		NextCursor string          `json:"nextCursor"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 4<<20)).Decode(&document); err != nil {
		return nil, "", fmt.Errorf("decode server software catalog: %w", err)
	}
	items := make([]Item, 0, len(document.Items))
	for _, item := range document.Items {
		items = append(items, Item{
			ID: item.ID, SoftwareID: item.SoftwareID, Name: item.Name, Description: item.Description,
			Publisher: item.Publisher, Category: item.Category, Version: item.Version,
			Artifacts: []Artifact{{
				Platform: item.Platform, Arch: item.Arch,
				URL:    catalog.resolve("/api/v1/software/packages/" + url.PathEscape(item.ID) + "/download").String(),
				SHA256: item.SHA256, FileName: item.FileName, Size: item.SizeBytes,
				Authorization: authorization, TrustedSource: true,
			}},
		})
	}
	return items, document.NextCursor, nil
}

func (catalog *ServerCatalog) resolve(path string) *url.URL {
	target := *catalog.baseURL
	target.Path = strings.TrimRight(target.Path, "/") + path
	target.RawPath = ""
	target.RawQuery = ""
	return &target
}

func matchingArtifact(item Item, platform, arch string) (Artifact, bool) {
	for _, artifact := range item.Artifacts {
		if artifact.Platform == platform && artifact.Arch == arch {
			return artifact, true
		}
	}
	return Artifact{}, false
}

func Find(items []Item, id, platform, arch string) (Item, Artifact, bool) {
	for _, item := range items {
		if item.ID != id {
			continue
		}
		artifact, ok := matchingArtifact(item, platform, arch)
		return item, artifact, ok
	}
	return Item{}, Artifact{}, false
}

func ValidateCatalog(items []Item) error {
	ids := make(map[string]struct{}, len(items))
	for _, item := range items {
		if !validSoftwareID(item.ID) || item.Name == "" || len(item.Name) > 100 || len(item.Description) > 500 || item.Publisher == "" || len(item.Publisher) > 100 || len(item.Category) > 50 || item.Version == "" || len(item.Version) > 64 || len(item.Artifacts) == 0 {
			return fmt.Errorf("invalid software catalog item %q", item.ID)
		}
		if item.SoftwareID != "" && !validSoftwareID(item.SoftwareID) {
			return fmt.Errorf("invalid software identifier for %q", item.ID)
		}
		if _, exists := ids[item.ID]; exists {
			return fmt.Errorf("duplicate software id %q", item.ID)
		}
		ids[item.ID] = struct{}{}
		targets := make(map[string]struct{}, len(item.Artifacts))
		for _, artifact := range item.Artifacts {
			if err := validateSoftwareArtifact(artifact); err != nil {
				return fmt.Errorf("invalid artifact for %s: %w", item.ID, err)
			}
			target := artifact.Platform + "/" + artifact.Arch
			if _, exists := targets[target]; exists {
				return fmt.Errorf("duplicate artifact target %s for %s", target, item.ID)
			}
			targets[target] = struct{}{}
		}
	}
	return nil
}

func validateSoftwareArtifact(artifact Artifact) error {
	if !validSoftwareID(artifact.Platform) || !validSoftwareID(artifact.Arch) || artifact.Size <= 0 || artifact.Size > maxSoftwarePackageSize {
		return errors.New("invalid target or size")
	}
	if artifact.FileName == "" || len(artifact.FileName) > 250 || artifact.FileName == "." || artifact.FileName == ".." || filepath.Base(artifact.FileName) != artifact.FileName || strings.Contains(artifact.FileName, "\\") {
		return errors.New("invalid file name")
	}
	digest, err := hex.DecodeString(artifact.SHA256)
	if err != nil || len(digest) != sha256.Size {
		return errors.New("invalid SHA-256 checksum")
	}
	if len(artifact.URL) > 2048 {
		return errors.New("download URL is too long")
	}
	parsed, err := url.Parse(artifact.URL)
	if err != nil || parsed.Host == "" || parsed.User != nil || parsed.Fragment != "" || parsed.Scheme != "https" && (!artifact.TrustedSource || parsed.Scheme != "http") {
		return errors.New("download URL must be HTTPS without credentials or fragment")
	}
	return nil
}

func validSoftwareID(id string) bool {
	if len(id) == 0 || len(id) > 64 {
		return false
	}
	for index, character := range id {
		if character >= 'a' && character <= 'z' || character >= '0' && character <= '9' || index > 0 && (character == '.' || character == '_' || character == '-') {
			continue
		}
		return false
	}
	return true
}

func CheckRedirect(request *http.Request, via []*http.Request) error {
	if len(via) >= 5 {
		return errors.New("too many redirects")
	}
	original := via[0].URL
	if !strings.EqualFold(request.URL.Scheme, original.Scheme) || !strings.EqualFold(request.URL.Host, original.Host) {
		return errors.New("software download redirect changed origin")
	}
	return nil
}
