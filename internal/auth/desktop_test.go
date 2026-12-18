package auth

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestValidateDesktopAuthorizationURL(t *testing.T) {
	target, err := url.Parse("https://soha.example.com")
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name string
		raw  string
		ok   bool
	}{
		{name: "exact server start URL", raw: "https://soha.example.com/api/v1/auth/desktop/attempts/attempt-1/start", ok: true},
		{name: "different origin", raw: "https://attacker.example/api/v1/auth/desktop/attempts/attempt-1/start"},
		{name: "downgraded scheme", raw: "http://soha.example.com/api/v1/auth/desktop/attempts/attempt-1/start"},
		{name: "different attempt", raw: "https://soha.example.com/api/v1/auth/desktop/attempts/attempt-2/start"},
		{name: "query", raw: "https://soha.example.com/api/v1/auth/desktop/attempts/attempt-1/start?next=evil"},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, err := ValidateAuthorizationURL(target, "attempt-1", test.raw)
			if (err == nil) != test.ok {
				t.Fatalf("validateDesktopAuthorizationURL() error = %v, want ok=%v", err, test.ok)
			}
		})
	}
}

func TestDesktopCallbackRejectsWrongAttemptWithoutCompleting(t *testing.T) {
	callbacks := make(chan Callback, 1)
	handler := NewCallbackHandler("/callback/random-path-token", "attempt-1", callbacks)
	request := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/callback/random-path-token?attempt=attempt-2&code=code-1", nil)
	request.RemoteAddr = "127.0.0.1:45123"
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest || len(callbacks) != 0 {
		t.Fatalf("wrong-attempt callback status=%d callbacks=%d", response.Code, len(callbacks))
	}
}

func TestDesktopCallbackAcceptsOnlyOnceAfterDelivery(t *testing.T) {
	callbacks := make(chan Callback, 1)
	handler := NewCallbackHandler("/callback/random-path-token", "attempt-1", callbacks)
	newRequest := func() *http.Request {
		request := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/callback/random-path-token?attempt=attempt-1&code=code-1", nil)
		request.RemoteAddr = "127.0.0.1:45123"
		return request
	}

	first := httptest.NewRecorder()
	handler.ServeHTTP(first, newRequest())
	if first.Code != http.StatusOK {
		t.Fatalf("first callback status=%d body=%s", first.Code, first.Body.String())
	}
	<-callbacks
	second := httptest.NewRecorder()
	handler.ServeHTTP(second, newRequest())
	if second.Code != http.StatusConflict || len(callbacks) != 0 {
		t.Fatalf("replayed callback status=%d callbacks=%d", second.Code, len(callbacks))
	}
}

func TestDesktopAuthResponseErrorDoesNotExposeUpstreamDetails(t *testing.T) {
	err := desktopAuthResponseError(
		http.StatusUnauthorized,
		[]byte(`{"error":{"code":"internal_provider_error","message":"secret=idp-token"}}`),
		"desktop_auth_exchange_failed",
		"Unable to complete desktop login",
	)
	if err.Status != http.StatusUnauthorized || err.Code != "desktop_auth_exchange_failed" || err.Message != "Unable to complete desktop login" {
		t.Fatalf("desktop auth error exposed upstream details: %#v", err)
	}
}

func TestSanitizeDesktopAuthCookiesRejectsDuplicateSessionCookie(t *testing.T) {
	_, err := sanitizeDesktopAuthCookies([]string{
		"soha_refresh_token=first; Path=/api/v1/auth",
		"soha_refresh_token=second; Path=/api/v1/auth",
	}, false)
	if err == nil {
		t.Fatal("duplicate desktop auth cookie was accepted")
	}
}

func TestSanitizeDesktopAuthCookiesRequiresCompleteSession(t *testing.T) {
	_, err := sanitizeDesktopAuthCookies([]string{"soha_refresh_token=refresh; Path=/api/v1/auth"}, false)
	if err == nil {
		t.Fatal("incomplete desktop auth cookies were accepted")
	}
}

func TestSanitizeDesktopAuthCookiesRequiresSecureHTTPSCookies(t *testing.T) {
	values := []string{
		"soha_refresh_token=refresh; Path=/api/v1/auth; HttpOnly",
		"soha_protocol_access_token=access; Path=/; HttpOnly",
	}
	if _, err := sanitizeDesktopAuthCookies(values, true); err == nil {
		t.Fatal("insecure HTTPS desktop auth cookies were accepted")
	}
	for index := range values {
		values[index] += "; Secure"
	}
	cookies, err := sanitizeDesktopAuthCookies(values, true)
	if err != nil {
		t.Fatal(err)
	}
	for _, value := range cookies {
		cookie, err := http.ParseSetCookie(value)
		if err != nil || !cookie.Secure {
			t.Fatalf("secure desktop auth cookie = %q, error = %v", value, err)
		}
	}
}

func TestDesktopCallbackRejectsNonLoopbackRemote(t *testing.T) {
	callbacks := make(chan Callback, 1)
	handler := NewCallbackHandler("/callback/random-path-token", "attempt-1", callbacks)
	request := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/callback/random-path-token?attempt=attempt-1&code=code-1", nil)
	request.RemoteAddr = "192.0.2.1:45123"
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest || len(callbacks) != 0 {
		t.Fatalf("non-loopback callback status=%d callbacks=%d", response.Code, len(callbacks))
	}
}
