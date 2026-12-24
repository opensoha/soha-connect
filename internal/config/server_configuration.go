package config

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/opensoha/soha-connect/internal/endpointservice"
)

const (
	configurationSourceEnvironment = "environment"
	SourceSaved                    = "saved"
	SourcePreset                   = "preset"
	SourceHosted                   = "hosted"
	SourceDefault                  = "default"

	machineServerPresetFilename     = "app-server-url.txt"
	machineHostedAllocatorFilename  = "app-hosted-allocator-url.txt"
	maxMachineConfigurationFileSize = 4 << 10
	AllocationTimeout               = 4 * time.Second

	AllocationResolved               = "resolved"
	hostedAllocationStatusUnassigned = "unassigned"
	AllocationFailed                 = "failed"
	hostedAllocationStatusDisabled   = "disabled"

	hostedAllocationAliasDomainSuffix = ".app.opensoha.com"
)

var (
	hostedAliasPattern = regexp.MustCompile(`^[a-z0-9]{8}$`)
	callHostedAlias    = endpointservice.CallHostedAlias
)

// AllocationStatus omits the machine credential so it can be returned to the renderer.
type AllocationStatus struct {
	Status    string `json:"status"`
	Code      string `json:"code,omitempty"`
	Retryable bool   `json:"retryable,omitempty"`
	Alias     string `json:"alias,omitempty"`
}

type Server struct {
	ServerURL          string
	Locked             bool
	Source             string
	CredentialsBlocked bool
	HostedAllocation   *AllocationStatus
	HostedAllocatorURL string
	PresetURL          string
}

type ServerInput struct {
	EnvironmentURL string
	SavedConfig    *StoredConfig
	PresetURL      string
	AllocatorURL   string
	Context        context.Context
	DefaultURL     string
}

func InitialServer(
	ctx context.Context,
	store *Store,
	presetURL string,
	allocatorURL string,
) Server {
	input := ServerInput{
		EnvironmentURL: os.Getenv("SOHA_SERVER_URL"),
		PresetURL:      presetURL,
		AllocatorURL:   allocatorURL,
		Context:        ctx,
		DefaultURL:     DefaultServerURL,
	}
	if config, err := store.Load(); err == nil {
		input.SavedConfig = &config
	}
	return ResolveServer(input)
}

func ResolveServer(input ServerInput) Server {
	if input.DefaultURL == "" {
		input.DefaultURL = DefaultServerURL
	}
	if raw := strings.TrimSpace(input.EnvironmentURL); raw != "" {
		result := Server{
			ServerURL:          raw,
			Locked:             true,
			Source:             configurationSourceEnvironment,
			PresetURL:          input.PresetURL,
			HostedAllocatorURL: input.AllocatorURL,
		}
		if normalized, err := NormalizeServerURL(raw); err == nil {
			result.ServerURL = normalized
			result.CredentialsBlocked = input.SavedConfig != nil &&
				input.SavedConfig.ServerURL == normalized &&
				input.SavedConfig.CredentialsBlocked
		}
		if input.AllocatorURL != "" {
			result.HostedAllocation = &AllocationStatus{Status: hostedAllocationStatusDisabled}
		}
		return result
	}
	if input.SavedConfig != nil {
		return Server{
			ServerURL:          input.SavedConfig.ServerURL,
			Source:             SourceSaved,
			CredentialsBlocked: input.SavedConfig.CredentialsBlocked,
			PresetURL:          input.PresetURL,
			HostedAllocatorURL: input.AllocatorURL,
		}
	}
	if preset := strings.TrimSpace(input.PresetURL); preset != "" {
		normalized, err := NormalizeServerURL(preset)
		if err == nil {
			return Server{
				ServerURL:          normalized,
				Source:             SourcePreset,
				PresetURL:          normalized,
				HostedAllocatorURL: input.AllocatorURL,
			}
		}
	}
	if allocator := strings.TrimSpace(input.AllocatorURL); allocator != "" {
		status := AllocationStatus{Status: hostedAllocationStatusUnassigned, Retryable: true}
		return Server{
			ServerURL:          input.DefaultURL,
			Source:             SourceHosted,
			HostedAllocation:   &status,
			PresetURL:          input.PresetURL,
			HostedAllocatorURL: allocator,
		}
	}
	return Server{
		ServerURL: input.DefaultURL,
		Source:    SourceDefault,
		PresetURL: input.PresetURL,
	}
}

func LoadMachineServerPreset(executableDir string) (string, error) {
	raw, err := readMachineConfigurationText(filepath.Join(executableDir, machineServerPresetFilename))
	if err != nil {
		return "", err
	}
	return NormalizeServerURL(raw)
}

func LoadHostedAllocatorConfiguration(executableDir, injectedURL string) (string, error) {
	raw := strings.TrimSpace(injectedURL)
	if raw == "" {
		fileValue, err := readMachineConfigurationText(filepath.Join(executableDir, machineHostedAllocatorFilename))
		if err != nil {
			return "", err
		}
		raw = fileValue
	}
	return normalizeHostedAllocatorURL(raw)
}

func readMachineConfigurationText(path string) (string, error) {
	file, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer func() { _ = file.Close() }()
	stat, err := file.Stat()
	if err != nil {
		return "", err
	}
	if stat.Size() > maxMachineConfigurationFileSize {
		return "", errors.New("machine configuration file is too large")
	}
	contents, err := io.ReadAll(io.LimitReader(file, maxMachineConfigurationFileSize+1))
	if err != nil {
		return "", err
	}
	if len(contents) > maxMachineConfigurationFileSize {
		return "", errors.New("machine configuration file is too large")
	}
	contents = bytes.TrimPrefix(contents, []byte{0xef, 0xbb, 0xbf})
	value := strings.TrimSpace(string(contents))
	if value == "" {
		return "", errors.New("machine configuration file is empty")
	}
	return value, nil
}

func normalizeHostedAllocatorURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return "", errors.New("hosted allocator URL is invalid")
	}
	if parsed.Scheme != "https" {
		return "", errors.New("hosted allocator URL must use HTTPS")
	}
	if parsed.Host == "" || parsed.Hostname() == "" {
		return "", errors.New("hosted allocator URL must include a host")
	}
	if parsed.User != nil || parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" {
		return "", errors.New("hosted allocator URL must not contain credentials, query, or fragment")
	}
	if parsed.Port() != "" {
		port, err := strconv.Atoi(parsed.Port())
		if err != nil || port < 1 || port > 65535 {
			return "", errors.New("hosted allocator URL contains an invalid port")
		}
	}
	return parsed.String(), nil
}

func AllocateHostedAlias(ctx context.Context) (string, AllocationStatus) {
	alias, err := callHostedAlias(ctx)
	if err != nil || !validHostedAlias(alias) {
		return "", hostedAllocationFailure("machine_allocation_unavailable", true)
	}
	return alias, AllocationStatus{Status: AllocationResolved, Alias: alias}
}

func hostedAllocationFailure(code string, retryable bool) AllocationStatus {
	return AllocationStatus{
		Status:    AllocationFailed,
		Code:      code,
		Retryable: retryable,
	}
}

func validHostedAlias(alias string) bool {
	return hostedAliasPattern.MatchString(alias)
}

func HostedServerURL(alias string) string {
	return "https://" + alias + hostedAllocationAliasDomainSuffix
}

func ExecutableDir() string {
	executable, err := os.Executable()
	if err != nil {
		return ""
	}
	if resolved, err := filepath.EvalSymlinks(executable); err == nil {
		executable = resolved
	}
	return filepath.Dir(executable)
}
