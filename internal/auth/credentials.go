package auth

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/zalando/go-keyring"
)

var ErrContractMismatch = errors.New("server response contract mismatch")

const (
	KeyringService           = "com.opensoha.app.session"
	RefreshCookieName        = "soha_refresh_token"
	ProtocolAccessCookieName = "soha_protocol_access_token"
)

type SystemKeyring struct{}

func (SystemKeyring) Set(service, user, password string) error {
	return keyring.Set(service, user, password)
}

func (SystemKeyring) Get(service, user string) (string, error) {
	return keyring.Get(service, user)
}

func (SystemKeyring) Delete(service, user string) error {
	return keyring.Delete(service, user)
}

func (SystemKeyring) DeleteAll(service string) error {
	return keyring.DeleteAll(service)
}

func CredentialAccount(target *url.URL) string {
	if target == nil {
		return ""
	}
	return target.String()
}

func RequiresSecureCookies(target *url.URL) bool {
	return target != nil && target.Scheme == "https"
}

func RefreshTokenFromSetCookies(values []string, requireSecure bool) (string, error) {
	var token string
	for _, value := range values {
		cookie, err := http.ParseSetCookie(value)
		if err != nil {
			if strings.HasPrefix(value, RefreshCookieName+"=") ||
				strings.HasPrefix(value, ProtocolAccessCookieName+"=") {
				return "", ErrContractMismatch
			}
			continue
		}
		if requireSecure &&
			(cookie.Name == RefreshCookieName || cookie.Name == ProtocolAccessCookieName) && !cookie.Secure {
			return "", ErrContractMismatch
		}
		if cookie.Name != RefreshCookieName {
			continue
		}
		if token != "" || cookie.Value == "" || cookie.MaxAge < 0 {
			return "", ErrContractMismatch
		}
		token = cookie.Value
	}
	if token == "" {
		return "", ErrContractMismatch
	}
	return token, nil
}

func RequestRefreshToken(request *http.Request) string {
	if request == nil {
		return ""
	}
	cookie, err := request.Cookie(RefreshCookieName)
	if err != nil {
		return ""
	}
	return cookie.Value
}

func RedactRefreshTokenAndScope(response *http.Response, generation uint64) (ResponseScope, error) {
	if response.Header.Get("Content-Encoding") != "" && response.Header.Get("Content-Encoding") != "identity" {
		return ResponseScope{}, ErrContractMismatch
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, desktopAuthMaxResponseBytes+1))
	_ = response.Body.Close()
	if err != nil || len(body) == 0 || len(body) > desktopAuthMaxResponseBytes {
		return ResponseScope{}, ErrContractMismatch
	}

	var envelope map[string]json.RawMessage
	if json.Unmarshal(body, &envelope) != nil {
		return ResponseScope{}, ErrContractMismatch
	}
	dataValue, ok := envelope["data"]
	if ok {
		var data map[string]json.RawMessage
		if json.Unmarshal(dataValue, &data) != nil {
			return ResponseScope{}, ErrContractMismatch
		}
		if tokensValue, hasTokens := data["tokens"]; hasTokens {
			var tokens map[string]json.RawMessage
			if json.Unmarshal(tokensValue, &tokens) != nil {
				return ResponseScope{}, ErrContractMismatch
			}
			if _, hasRefreshToken := tokens["refreshToken"]; hasRefreshToken {
				delete(tokens, "refreshToken")
				data["tokens"], err = json.Marshal(tokens)
				if err != nil {
					return ResponseScope{}, ErrContractMismatch
				}
				envelope["data"], err = json.Marshal(data)
				if err != nil {
					return ResponseScope{}, ErrContractMismatch
				}
				body, err = json.Marshal(envelope)
				if err != nil {
					return ResponseScope{}, ErrContractMismatch
				}
			}
		}
	}

	response.Body = io.NopCloser(bytes.NewReader(body))
	response.ContentLength = int64(len(body))
	response.Header.Set("Content-Length", strconv.Itoa(len(body)))
	response.Header.Del("Content-Encoding")
	return VerifiedScope(body, generation), nil
}
