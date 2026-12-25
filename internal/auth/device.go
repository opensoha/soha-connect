package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/opensoha/soha-connect/internal/cleanup"
)

type DeviceAttempt struct {
	GrantID         string    `json:"grantId"`
	DeviceCode      string    `json:"deviceCode"`
	UserCode        string    `json:"userCode"`
	VerificationURI string    `json:"verificationUri"`
	ExpiresIn       int       `json:"expiresIn"`
	ExpiresAt       time.Time `json:"expiresAt"`
	Interval        int       `json:"interval"`
}

type DevicePollResult struct {
	Status       string
	RetryAfter   int
	Exchange     *Exchange
	ErrorCode    string
	ErrorMessage string
}

func CreateDeviceAuthorization(
	ctx context.Context,
	client *http.Client,
	target *url.URL,
	deviceName string,
	clientVersion string,
	codeVerifier string,
) (DeviceAttempt, *DesktopError) {
	payload, err := json.Marshal(map[string]string{
		"clientId":            "soha-connect",
		"clientVersion":       clientVersion,
		"deviceName":          deviceName,
		"codeChallenge":       CodeChallenge(codeVerifier),
		"codeChallengeMethod": "S256",
	})
	if err != nil {
		return DeviceAttempt{}, newDesktopAuthError(http.StatusInternalServerError, "device_auth_unavailable", "Unable to prepare device login")
	}
	requestURL := *target
	requestURL.Path = "/api/v1/auth/cli/device-authorizations"
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, requestURL.String(), bytes.NewReader(payload))
	if err != nil {
		return DeviceAttempt{}, newDesktopAuthError(http.StatusInternalServerError, "device_auth_unavailable", "Unable to prepare device login")
	}
	request.Header.Set("Accept", "application/json")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Request-ID", NewRequestID())
	response, err := client.Do(request)
	if err != nil {
		return DeviceAttempt{}, newDesktopAuthError(http.StatusBadGateway, "upstream_unavailable", "Soha Server is unavailable")
	}
	defer cleanup.Close(response.Body)
	body, err := readDesktopAuthBody(response.Body)
	if err != nil {
		return DeviceAttempt{}, newDesktopAuthError(http.StatusBadGateway, "device_auth_contract_mismatch", "Invalid Soha Server device login response")
	}
	if response.StatusCode != http.StatusOK && response.StatusCode != http.StatusCreated {
		return DeviceAttempt{}, desktopAuthResponseError(response.StatusCode, body, "device_auth_create_failed", "Unable to create device login")
	}
	var envelope struct {
		Data DeviceAttempt `json:"data"`
	}
	if json.Unmarshal(body, &envelope) != nil ||
		envelope.Data.GrantID == "" ||
		envelope.Data.DeviceCode == "" ||
		envelope.Data.UserCode == "" ||
		envelope.Data.VerificationURI == "" {
		return DeviceAttempt{}, newDesktopAuthError(http.StatusBadGateway, "device_auth_contract_mismatch", "Invalid Soha Server device login response")
	}
	verifiedURI, urlErr := ValidateDeviceVerificationURL(target, envelope.Data.VerificationURI)
	if urlErr != nil {
		return DeviceAttempt{}, urlErr
	}
	envelope.Data.VerificationURI = verifiedURI
	if envelope.Data.Interval < 1 {
		envelope.Data.Interval = 5
	}
	return envelope.Data, nil
}

// ValidateDeviceVerificationURL ensures a device-code verification link uses
// the same scheme and host as the configured Soha server before opening it.
func ValidateDeviceVerificationURL(target *url.URL, raw string) (string, *DesktopError) {
	trimmed := strings.TrimSpace(raw)
	if target == nil || (target.Scheme != "https" && target.Scheme != "http") || trimmed == "" || len(trimmed) > 2048 || strings.HasPrefix(trimmed, "-") {
		return "", newDesktopAuthError(http.StatusBadGateway, "device_auth_contract_mismatch", "Invalid Soha Server device login response")
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Opaque != "" || parsed.User != nil || !strings.EqualFold(parsed.Scheme, target.Scheme) || !strings.EqualFold(parsed.Host, target.Host) {
		return "", newDesktopAuthError(http.StatusBadGateway, "device_auth_contract_mismatch", "Invalid Soha Server device login response")
	}
	return parsed.String(), nil
}

func PollDeviceToken(
	ctx context.Context,
	client *http.Client,
	target *url.URL,
	deviceCode string,
	codeVerifier string,
	claimRequestID string,
	generation uint64,
) (DevicePollResult, *DesktopError) {
	payload, err := json.Marshal(map[string]string{
		"deviceCode":     deviceCode,
		"codeVerifier":   codeVerifier,
		"claimRequestId": claimRequestID,
	})
	if err != nil {
		return DevicePollResult{}, newDesktopAuthError(http.StatusInternalServerError, "device_auth_unavailable", "Unable to poll device login")
	}
	requestURL := *target
	requestURL.Path = "/api/v1/auth/cli/device-token"
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, requestURL.String(), bytes.NewReader(payload))
	if err != nil {
		return DevicePollResult{}, newDesktopAuthError(http.StatusInternalServerError, "device_auth_unavailable", "Unable to poll device login")
	}
	request.Header.Set("Accept", "application/json")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Request-ID", NewRequestID())
	response, err := client.Do(request)
	if err != nil {
		return DevicePollResult{}, newDesktopAuthError(http.StatusBadGateway, "upstream_unavailable", "Soha Server is unavailable")
	}
	defer cleanup.Close(response.Body)
	if response.StatusCode == http.StatusOK {
		exchange, err := ReadDesktopExchange(response, RequiresSecureCookies(target), generation)
		if err != nil {
			return DevicePollResult{}, newDesktopAuthError(http.StatusBadGateway, "device_auth_contract_mismatch", "Invalid Soha Server device login response")
		}
		return DevicePollResult{Status: "authenticated", Exchange: &exchange}, nil
	}
	body, _ := readDesktopAuthBody(response.Body)
	var errEnv struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	if json.Unmarshal(body, &errEnv) != nil {
		errEnv.Error.Code = ""
	}
	errorCode := errEnv.Error.Code
	if response.StatusCode == http.StatusConflict && errorCode == "authorization_pending" ||
		response.StatusCode == http.StatusTooManyRequests && (errorCode == "slow_down" || errorCode == "rate_limited") {
		retryAfter := 2
		if raw := response.Header.Get("Retry-After"); raw != "" {
			if parsed, convErr := strconv.Atoi(raw); convErr == nil && parsed > 0 {
				retryAfter = parsed
			}
		}
		return DevicePollResult{Status: "pending", RetryAfter: retryAfter}, nil
	}
	message := "Device authorization failed or expired"
	switch errorCode {
	case "expired_token":
		message = "Device authorization expired; please start again"
	case "device_authorization_denied":
		message = "Device authorization was denied"
	case "device_authorization_cancelled":
		message = "Device authorization was cancelled"
	case "device_authorization_closed", "device_already_claimed":
		message = "Device authorization is closed; please start again"
	default:
		errorCode = "device_auth_failed"
	}
	return DevicePollResult{
		Status:       "error",
		ErrorCode:    errorCode,
		ErrorMessage: message,
	}, nil
}

func CancelDeviceAuthorization(
	ctx context.Context,
	client *http.Client,
	target *url.URL,
	deviceCode string,
	codeVerifier string,
) {
	payload, err := json.Marshal(map[string]string{
		"deviceCode":   deviceCode,
		"codeVerifier": codeVerifier,
	})
	if err != nil {
		return
	}
	requestURL := *target
	requestURL.Path = "/api/v1/auth/cli/device-authorizations/cancel"
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, requestURL.String(), bytes.NewReader(payload))
	if err != nil {
		return
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := client.Do(request)
	if err == nil {
		defer cleanup.Close(response.Body)
	}
}
