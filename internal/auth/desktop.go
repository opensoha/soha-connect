package auth

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync/atomic"
	"time"

	"github.com/opensoha/soha-connect/internal/cleanup"
)

const (
	DefaultTimeout              = 10 * time.Minute
	desktopAuthMaxResponseBytes = 1 << 20
)

type Attempt struct {
	AttemptID        string    `json:"attemptId"`
	AuthorizationURL string    `json:"authorizationUrl"`
	ExpiresAt        time.Time `json:"expiresAt"`
}

type Callback struct {
	AttemptID string
	Code      string
	Error     string
}

type DesktopClientMeta struct {
	ClientID      string
	DeviceName    string
	ClientVersion string
}

type Exchange struct {
	RefreshToken string        `json:"-"`
	Scope        ResponseScope `json:"-"`
	Body         []byte
	Cookies      []string `json:"-"`
	RequestID    string
}

type DesktopError struct {
	Status  int
	Code    string
	Message string
}

func (e *DesktopError) Error() string { return e.Code }

func CreateAttempt(
	ctx context.Context,
	client *http.Client,
	target *url.URL,
	providerID string,
	redirectURI string,
	codeVerifier string,
) (Attempt, *DesktopError) {
	return CreateAttemptWithMeta(ctx, client, target, providerID, redirectURI, codeVerifier, DesktopClientMeta{})
}

func CreateAttemptWithMeta(
	ctx context.Context,
	client *http.Client,
	target *url.URL,
	providerID string,
	redirectURI string,
	codeVerifier string,
	meta DesktopClientMeta,
) (Attempt, *DesktopError) {
	bodyMap := map[string]string{
		"providerId":          providerID,
		"redirectUri":         redirectURI,
		"codeChallenge":       CodeChallenge(codeVerifier),
		"codeChallengeMethod": "S256",
	}
	if strings.TrimSpace(meta.ClientID) != "" {
		bodyMap["clientId"] = strings.TrimSpace(meta.ClientID)
	}
	if strings.TrimSpace(meta.DeviceName) != "" {
		bodyMap["deviceName"] = strings.TrimSpace(meta.DeviceName)
	}
	if strings.TrimSpace(meta.ClientVersion) != "" {
		bodyMap["clientVersion"] = strings.TrimSpace(meta.ClientVersion)
	}
	payload, err := json.Marshal(bodyMap)
	if err != nil {
		return Attempt{}, newDesktopAuthError(http.StatusInternalServerError, "desktop_auth_unavailable", "Unable to prepare desktop login")
	}
	requestURL := *target
	requestURL.Path = "/api/v1/auth/desktop/attempts"
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, requestURL.String(), bytes.NewReader(payload))
	if err != nil {
		return Attempt{}, newDesktopAuthError(http.StatusInternalServerError, "desktop_auth_unavailable", "Unable to prepare desktop login")
	}
	request.Header.Set("Accept", "application/json")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Request-ID", NewRequestID())
	response, err := client.Do(request)
	if err != nil {
		return Attempt{}, newDesktopAuthError(http.StatusBadGateway, "upstream_unavailable", "Soha Server is unavailable")
	}
	defer cleanup.Close(response.Body)
	body, err := readDesktopAuthBody(response.Body)
	if err != nil {
		return Attempt{}, newDesktopAuthError(http.StatusBadGateway, "desktop_auth_contract_mismatch", "Invalid Soha Server desktop login response")
	}
	if response.StatusCode != http.StatusCreated {
		return Attempt{}, desktopAuthResponseError(response.StatusCode, body, "desktop_auth_create_failed", "Unable to create desktop login")
	}
	var envelope struct {
		Data Attempt `json:"data"`
	}
	if json.Unmarshal(body, &envelope) != nil || envelope.Data.AttemptID == "" || envelope.Data.AuthorizationURL == "" || envelope.Data.ExpiresAt.IsZero() {
		return Attempt{}, newDesktopAuthError(http.StatusBadGateway, "desktop_auth_contract_mismatch", "Invalid Soha Server desktop login response")
	}
	return envelope.Data, nil
}

func ExchangeCode(
	ctx context.Context,
	client *http.Client,
	target *url.URL,
	callback Callback,
	codeVerifier string,
	generation uint64,
) (Exchange, *DesktopError) {
	payload, err := json.Marshal(map[string]string{"code": callback.Code, "codeVerifier": codeVerifier})
	if err != nil {
		return Exchange{}, newDesktopAuthError(http.StatusInternalServerError, "desktop_auth_unavailable", "Unable to complete desktop login")
	}
	requestURL := *target
	requestURL.Path = "/api/v1/auth/desktop/attempts/" + url.PathEscape(callback.AttemptID) + "/exchange"
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, requestURL.String(), bytes.NewReader(payload))
	if err != nil {
		return Exchange{}, newDesktopAuthError(http.StatusInternalServerError, "desktop_auth_unavailable", "Unable to complete desktop login")
	}
	request.Header.Set("Accept", "application/json")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Request-ID", NewRequestID())
	response, err := client.Do(request)
	if err != nil {
		return Exchange{}, newDesktopAuthError(http.StatusBadGateway, "upstream_unavailable", "Soha Server is unavailable")
	}
	defer cleanup.Close(response.Body)
	if response.StatusCode != http.StatusOK {
		return Exchange{}, desktopAuthResponseError(response.StatusCode, nil, "desktop_auth_exchange_failed", "Unable to complete desktop login")
	}
	exchange, err := ReadDesktopExchange(response, RequiresSecureCookies(target), generation)
	if err != nil {
		return Exchange{}, newDesktopAuthError(http.StatusBadGateway, "desktop_auth_contract_mismatch", "Invalid Soha Server desktop login response")
	}
	return exchange, nil
}

func ReadDesktopExchange(response *http.Response, secure bool, generation uint64) (Exchange, error) {
	if encoding := response.Header.Get("Content-Encoding"); response.StatusCode != http.StatusOK || (encoding != "" && encoding != "identity") {
		return Exchange{}, ErrContractMismatch
	}
	body, err := readDesktopAuthBody(response.Body)
	if err != nil {
		return Exchange{}, ErrContractMismatch
	}
	var envelope struct {
		Data struct {
			User   json.RawMessage `json:"user"`
			Tokens struct {
				AccessToken  string `json:"accessToken"`
				RefreshToken string `json:"refreshToken,omitempty"`
			} `json:"tokens"`
		} `json:"data"`
	}
	if json.Unmarshal(body, &envelope) != nil || strings.TrimSpace(envelope.Data.Tokens.AccessToken) == "" {
		return Exchange{}, ErrContractMismatch
	}
	scope := VerifiedScope(body, generation)
	if scope.UserID == "" {
		return Exchange{}, ErrContractMismatch
	}
	tokens := &envelope.Data.Tokens
	cookies, refresh, err := sanitizeDesktopAuthCookies(response.Header.Values("Set-Cookie"), secure, tokens.AccessToken, tokens.RefreshToken)
	if err != nil {
		return Exchange{}, ErrContractMismatch
	}
	// JSON-only credentials must survive injection into the refresh request as a cookie.
	if refresh == "" || strings.TrimSpace(refresh) != refresh || (&http.Cookie{Name: RefreshCookieName, Value: refresh}).Valid() != nil {
		return Exchange{}, ErrContractMismatch
	}
	tokens.RefreshToken = ""
	public, err := json.Marshal(envelope)
	if err != nil {
		return Exchange{}, ErrContractMismatch
	}
	return Exchange{
		Body:         public,
		Cookies:      cookies,
		RequestID:    response.Header.Get("X-Request-ID"),
		RefreshToken: refresh,
		Scope:        scope,
	}, nil
}

var allowedCallbackQueryKeys = map[string]struct{}{
	"attempt": {},
	"code":    {},
	"error":   {},
	"theme":   {},
	"lang":    {},
	"bg":      {},
	"paper":   {},
	"primary": {},
	"ph":      {},
	"border":  {},
	"ink":     {},
	"text":    {},
	"muted":   {},
	"sky":     {},
	"radius":  {},
}

func NewCallbackHandler(path, attemptID string, callbacks chan<- Callback) http.Handler {
	var received atomic.Bool
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		remoteHost, _, err := net.SplitHostPort(request.RemoteAddr)
		if request.Method != http.MethodGet || request.URL.Path != path || err != nil || remoteHost != "127.0.0.1" {
			writeCallbackPage(writer, request, http.StatusBadRequest, callbackVariantInvalid)
			return
		}
		query, err := url.ParseQuery(request.URL.RawQuery)
		if err != nil || len(query["attempt"]) != 1 {
			writeCallbackPage(writer, request, http.StatusBadRequest, callbackVariantInvalid)
			return
		}
		for key, values := range query {
			if _, ok := allowedCallbackQueryKeys[key]; !ok || len(values) != 1 {
				writeCallbackPage(writer, request, http.StatusBadRequest, callbackVariantInvalid)
				return
			}
		}
		hasCode := len(query["code"]) == 1
		hasError := len(query["error"]) == 1
		if hasCode == hasError {
			writeCallbackPage(writer, request, http.StatusBadRequest, callbackVariantInvalid)
			return
		}
		callback := Callback{
			AttemptID: query.Get("attempt"),
			Code:      query.Get("code"),
			Error:     query.Get("error"),
		}
		if !ConstantTimeEqual(callback.AttemptID, attemptID) {
			writeCallbackPage(writer, request, http.StatusBadRequest, callbackVariantInvalid)
			return
		}
		if hasCode && (callback.Code == "" || len(callback.Code) > 512) {
			writeCallbackPage(writer, request, http.StatusBadRequest, callbackVariantInvalid)
			return
		}
		if hasError && (callback.Error == "" || len(callback.Error) > 128) {
			writeCallbackPage(writer, request, http.StatusBadRequest, callbackVariantInvalid)
			return
		}
		if !received.CompareAndSwap(false, true) {
			writeCallbackPage(writer, request, http.StatusConflict, callbackVariantAlready)
			return
		}
		select {
		case callbacks <- callback:
			if hasError {
				writeCallbackPage(writer, request, http.StatusOK, callbackVariantCancelled)
			} else {
				writeCallbackPage(writer, request, http.StatusOK, callbackVariantSuccess)
			}
		default:
			writeCallbackPage(writer, request, http.StatusConflict, callbackVariantAlready)
		}
	})
}

func sanitizeDesktopAuthCookies(values []string, requireSecure bool, access, refresh string) ([]string, string, error) {
	expectedPaths := map[string]string{
		RefreshCookieName:        "/api/v1/auth",
		ProtocolAccessCookieName: "/",
	}
	seen := make(map[string]bool, len(expectedPaths))
	cookies := make([]string, 0, len(expectedPaths))
	for _, value := range values {
		cookie, err := http.ParseSetCookie(value)
		if err != nil {
			return nil, "", err
		}
		path, allowed := expectedPaths[cookie.Name]
		if !allowed {
			continue
		}
		if seen[cookie.Name] || cookie.Value == "" || cookie.MaxAge < 0 {
			return nil, "", errors.New("invalid desktop auth cookie")
		}
		if requireSecure && !cookie.Secure {
			return nil, "", errors.New("insecure desktop auth cookie")
		}
		switch cookie.Name {
		case RefreshCookieName:
			if refresh != "" && !ConstantTimeEqual(refresh, cookie.Value) {
				return nil, "", ErrContractMismatch
			}
			refresh = cookie.Value
		case ProtocolAccessCookieName:
			if !ConstantTimeEqual(access, cookie.Value) {
				return nil, "", ErrContractMismatch
			}
		}
		seen[cookie.Name] = true
		cookie.Path = path
		cookie.Domain = ""
		cookie.HttpOnly = true
		cookie.SameSite = http.SameSiteLaxMode
		cookie.Partitioned = false
		cookie.Raw = ""
		cookie.Unparsed = nil
		cookies = append(cookies, cookie.String())
	}
	if len(seen) != 0 && len(seen) != len(expectedPaths) {
		return nil, "", errors.New("missing desktop auth cookie")
	}
	return cookies, refresh, nil
}

func ValidateAuthorizationURL(target *url.URL, attemptID, rawURL string) (string, error) {
	parsed, err := url.Parse(rawURL)
	expectedPath := "/api/v1/auth/desktop/attempts/" + url.PathEscape(attemptID) + "/start"
	if err != nil || target == nil || attemptID == "" || len(attemptID) > 128 || parsed.Scheme != target.Scheme ||
		parsed.Host != target.Host || parsed.User != nil || parsed.Opaque != "" || parsed.EscapedPath() != expectedPath ||
		parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" {
		return "", errors.New("invalid desktop authorization URL")
	}
	return parsed.String(), nil
}

func CodeChallenge(verifier string) string {
	digest := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(digest[:])
}

func readDesktopAuthBody(reader io.Reader) ([]byte, error) {
	body, err := io.ReadAll(io.LimitReader(reader, desktopAuthMaxResponseBytes+1))
	if err != nil || len(body) == 0 || len(body) > desktopAuthMaxResponseBytes {
		return nil, errors.New("invalid desktop auth response")
	}
	return body, nil
}

func desktopAuthResponseError(status int, _ []byte, fallbackCode, fallbackMessage string) *DesktopError {
	if status < http.StatusBadRequest || status > 599 {
		status = http.StatusBadGateway
	}
	return newDesktopAuthError(status, fallbackCode, fallbackMessage)
}

func newDesktopAuthError(status int, code, message string) *DesktopError {
	return &DesktopError{Status: status, Code: code, Message: message}
}
