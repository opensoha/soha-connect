package auth

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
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
	_, _, err := sanitizeDesktopAuthCookies([]string{
		"soha_refresh_token=first; Path=/api/v1/auth",
		"soha_refresh_token=second; Path=/api/v1/auth",
	}, false, "access", "")
	if err == nil {
		t.Fatal("duplicate desktop auth cookie was accepted")
	}
}

func TestSanitizeDesktopAuthCookiesRequiresCompleteSession(t *testing.T) {
	_, _, err := sanitizeDesktopAuthCookies([]string{"soha_refresh_token=refresh; Path=/api/v1/auth"}, false, "access", "")
	if err == nil {
		t.Fatal("incomplete desktop auth cookies were accepted")
	}
}

func TestSanitizeDesktopAuthCookiesRequiresSecureHTTPSCookies(t *testing.T) {
	values := []string{
		"soha_refresh_token=refresh; Path=/api/v1/auth; HttpOnly",
		"soha_protocol_access_token=access; Path=/; HttpOnly",
	}
	if _, _, err := sanitizeDesktopAuthCookies(values, true, "access", ""); err == nil {
		t.Fatal("insecure HTTPS desktop auth cookies were accepted")
	}
	for index := range values {
		values[index] += "; Secure"
	}
	cookies, _, err := sanitizeDesktopAuthCookies(values, true, "access", "")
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

func TestReadDesktopExchangeCredentials(t *testing.T) {
	const refresh = "soha_refresh_token=private-refresh; Secure"
	const access = "soha_protocol_access_token=access; Secure"
	for _, tc := range []struct {
		name, token string
		cookies     []string
		ok          bool
	}{
		{"JSON only", "private-refresh", nil, true},
		{"JSON with unrelated cookie", "private-refresh", []string{"routing=opaque"}, true},
		{"legacy cookies", "", []string{refresh, access}, true},
		{"matching credentials", "private-refresh", []string{access, refresh}, true},
		{"missing credentials", "", nil, false},
		{"invalid refresh token", "in;valid", nil, false},
		{"conflicting refresh", "another", []string{refresh, access}, false},
		{"conflicting access", "private-refresh", []string{refresh, "soha_protocol_access_token=other; Secure"}, false},
		{"partial cookies", "private-refresh", []string{refresh}, false},
		{"deleted cookie", "private-refresh", []string{refresh + "; Max-Age=0", access}, false},
		{"insecure cookie", "private-refresh", []string{refresh, "soha_protocol_access_token=access"}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			response := httptest.NewRecorder()
			for _, c := range tc.cookies {
				response.Header().Add("Set-Cookie", c)
			}
			_, _ = response.WriteString(`{"data":{"user":{"userId":"user"},"tokens":{"sessionId":"session","accessToken":"access","refreshToken":"` + tc.token + `"}}}`)
			exchange, err := ReadDesktopExchange(response.Result(), true, 7)
			if (err == nil) != tc.ok {
				t.Fatalf("unexpected exchange result: %v", err)
			}
			if !tc.ok {
				return
			}
			if exchange.RefreshToken != "private-refresh" || exchange.Scope != (ResponseScope{Generation: 7, UserID: "user", SessionID: "session"}) {
				t.Fatal("missing native credentials or scope")
			}
			if strings.Contains(string(exchange.Body), "refreshToken") || strings.Contains(string(exchange.Body), "private-refresh") || strings.Contains(string(exchange.Body), "sessionId") {
				t.Fatal("native data leaked to the renderer")
			}
		})
	}
}

func TestDesktopCallbackRendersBrandedHTMLAndDeepLink(t *testing.T) {
	t.Run("success includes sky and launch sha256 CSP hashes and canvas", func(t *testing.T) {
		callbacks := make(chan Callback, 1)
		handler := NewCallbackHandler("/callback/random-path-token", "attempt-1", callbacks)
		request := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/callback/random-path-token?attempt=attempt-1&code=code-1", nil)
		request.RemoteAddr = "127.0.0.1:45123"
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)

		if response.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", response.Code)
		}
		if ct := response.Header().Get("Content-Type"); ct != "text/html; charset=utf-8" {
			t.Fatalf("Content-Type = %q", ct)
		}
		csp := response.Header().Get("Content-Security-Policy")
		for _, wantHash := range []string{"'sha256-" + callbackSkyScriptHash + "'", "'sha256-" + callbackLaunchScriptHash + "'"} {
			if !strings.Contains(csp, wantHash) {
				t.Fatalf("CSP missing %s: %q", wantHash, csp)
			}
		}
		body := response.Body.String()
		for _, want := range []string{
			`<canvas id="soha-ambient-sky"`,
			"--soha-bg-wash: #f4f4f4;",
			"--soha-bg-wash: #000000;",
			"--soha-paper: #0a0a0a;",
			"soha-connect://auth/return",
			"Soha Connect · 登录授权",
			`viewBox="0 0 400 400"`,
			callbackLaunchScript,
		} {
			if !strings.Contains(body, want) {
				t.Fatalf("success HTML missing %q", want)
			}
		}
	})

	t.Run("cancelled includes sky canvas CSP and omits auto-open script", func(t *testing.T) {
		callbacks := make(chan Callback, 1)
		handler := NewCallbackHandler("/callback/random-path-token", "attempt-1", callbacks)
		request := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/callback/random-path-token?attempt=attempt-1&error=access_denied", nil)
		request.RemoteAddr = "127.0.0.1:45123"
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)

		if response.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", response.Code)
		}
		csp := response.Header().Get("Content-Security-Policy")
		if !strings.Contains(csp, "'sha256-"+callbackSkyScriptHash+"'") {
			t.Fatalf("cancelled CSP missing sky script hash: %q", csp)
		}
		if strings.Contains(csp, callbackLaunchScriptHash) {
			t.Fatalf("cancelled CSP must not allow launch script: %q", csp)
		}
		body := response.Body.String()
		if !strings.Contains(body, "soha-connect://auth/return") || strings.Contains(body, callbackLaunchScript) {
			t.Fatalf("unexpected cancelled HTML: launch=%v", strings.Contains(body, callbackLaunchScript))
		}
	})

	t.Run("applies theme, locale, and hex-validated custom colors", func(t *testing.T) {
		callbacks := make(chan Callback, 1)
		handler := NewCallbackHandler("/callback/random-path-token", "attempt-1", callbacks)
		request := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/callback/random-path-token?attempt=attempt-1&code=code-1&theme=dark&lang=en_US&bg=111111&border=334155&ink=f8fafc&primary=7c3aed&ph=a78bfa&radius=18&sky=1677ff,4096ff,38bdf8", nil)
		request.RemoteAddr = "127.0.0.1:45123"
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)

		if response.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", response.Code)
		}
		body := response.Body.String()
		for _, want := range []string{
			`<html lang="en-US" data-theme="dark">`,
			"Sign-In Complete",
			"Open Soha Connect",
			"--soha-bg-wash:#111111;",
			"--soha-border:#334155;",
			"--soha-ink:#f8fafc;",
			"--soha-primary:#7c3aed;",
			"--soha-primary-hover:#a78bfa;",
			"--soha-card-radius:21px;--soha-btn-radius:999px;",
		} {
			if !strings.Contains(body, want) {
				t.Fatalf("themed/en HTML missing %q", want)
			}
		}
	})

	t.Run("rejects unknown query params", func(t *testing.T) {
		callbacks := make(chan Callback, 1)
		handler := NewCallbackHandler("/callback/random-path-token", "attempt-1", callbacks)
		request := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/callback/random-path-token?attempt=attempt-1&code=code-1&evil=1", nil)
		request.RemoteAddr = "127.0.0.1:45123"
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)

		if response.Code != http.StatusBadRequest || len(callbacks) != 0 {
			t.Fatalf("unknown param status=%d callbacks=%d", response.Code, len(callbacks))
		}
	})

	t.Run("ignores non-hex CSS injection attempts in color params", func(t *testing.T) {
		callbacks := make(chan Callback, 1)
		handler := NewCallbackHandler("/callback/random-path-token", "attempt-1", callbacks)
		raw := "http://127.0.0.1/callback/random-path-token?attempt=attempt-1&code=code-1&bg=" + url.QueryEscape("red;body{display:none}")
		request := httptest.NewRequest(http.MethodGet, raw, nil)
		request.RemoteAddr = "127.0.0.1:45123"
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)

		if response.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", response.Code)
		}
		if strings.Contains(response.Body.String(), "display:none") {
			t.Fatal("malicious CSS color param leaked into rendered HTML")
		}
	})

	t.Run("gives palette override CSS specificity above dark-mode rules", func(t *testing.T) {
		callbacks := make(chan Callback, 1)
		handler := NewCallbackHandler("/callback/random-path-token", "attempt-1", callbacks)
		raw := "http://127.0.0.1/callback/random-path-token?attempt=attempt-1&code=code-1&theme=dark&bg=111111&primary=ff5500"
		request := httptest.NewRequest(http.MethodGet, raw, nil)
		request.RemoteAddr = "127.0.0.1:45123"
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)

		body := response.Body.String()
		darkIdx := strings.Index(body, `:root[data-theme="dark"]`)
		overrideIdx := strings.Index(body, `:root:root {`)
		if darkIdx < 0 || overrideIdx <= darkIdx {
			t.Fatalf("expected :root:root override after dark rule (dark=%d override=%d)", darkIdx, overrideIdx)
		}
	})
}

func TestValidateDeviceVerificationURL(t *testing.T) {
	target, err := url.Parse("https://soha.example.com")
	if err != nil {
		t.Fatal(err)
	}
	if got, urlErr := ValidateDeviceVerificationURL(target, "https://soha.example.com/auth/device?code=123456"); urlErr != nil || got != "https://soha.example.com/auth/device?code=123456" {
		t.Fatalf("valid URL rejected: got=%q err=%v", got, urlErr)
	}
	for _, bad := range []string{
		"",
		"-a",
		"file:///etc/passwd",
		"smb://evil.example/share",
		"https://evil.example/auth/device",
		"https://user:pass@soha.example.com/auth/device",
		"http://soha.example.com/auth/device",
		"javascript:alert(1)",
	} {
		if _, urlErr := ValidateDeviceVerificationURL(target, bad); urlErr == nil {
			t.Fatalf("expected %q to be rejected", bad)
		}
	}
}
