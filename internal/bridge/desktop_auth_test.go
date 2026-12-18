package bridge

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/opensoha/soha-connect/internal/auth"
	authtest "github.com/opensoha/soha-connect/internal/auth/authtest"
	"github.com/opensoha/soha-connect/internal/cleanup"
)

func TestAppHostDesktopAuthCompletesThroughSystemBrowser(t *testing.T) {
	const (
		attemptID    = "attempt-123"
		callbackCode = "callback-code"
	)
	var redirectURI string
	var codeChallenge string
	var exchangedVerifier string

	upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		switch {
		case request.Method == http.MethodPost && request.URL.Path == "/api/v1/auth/desktop/attempts":
			var input struct {
				ProviderID          string `json:"providerId"`
				RedirectURI         string `json:"redirectUri"`
				CodeChallenge       string `json:"codeChallenge"`
				CodeChallengeMethod string `json:"codeChallengeMethod"`
			}
			if err := json.NewDecoder(request.Body).Decode(&input); err != nil {
				t.Fatal(err)
			}
			if input.ProviderID != "oidc-main" || input.CodeChallengeMethod != "S256" {
				t.Fatalf("unexpected create payload: %#v", input)
			}
			redirectURI = input.RedirectURI
			codeChallenge = input.CodeChallenge
			writer.WriteHeader(http.StatusCreated)
			_, _ = io.WriteString(writer, `{"data":{"attemptId":"`+attemptID+`","authorizationUrl":"`+upstreamURL(request)+`/api/v1/auth/desktop/attempts/`+attemptID+`/start","expiresAt":"2099-01-01T00:00:00Z"}}`)
		case request.Method == http.MethodGet && request.URL.Path == "/api/v1/auth/desktop/attempts/"+attemptID+"/start":
			http.Redirect(writer, request, redirectURI+"?attempt="+attemptID+"&code="+callbackCode, http.StatusTemporaryRedirect)
		case request.Method == http.MethodPost && request.URL.Path == "/api/v1/auth/desktop/attempts/"+attemptID+"/exchange":
			var input struct {
				Code         string `json:"code"`
				CodeVerifier string `json:"codeVerifier"`
			}
			if err := json.NewDecoder(request.Body).Decode(&input); err != nil {
				t.Fatal(err)
			}
			exchangedVerifier = input.CodeVerifier
			if input.Code != callbackCode || auth.CodeChallenge(input.CodeVerifier) != codeChallenge {
				t.Fatalf("invalid exchange payload: %#v", input)
			}
			writer.Header().Add("Set-Cookie", "soha_refresh_token=refresh; Path=/wrong; Domain=example.com; SameSite=Strict")
			writer.Header().Add("Set-Cookie", "soha_protocol_access_token=access; Path=/wrong; SameSite=None")
			writer.Header().Add("Set-Cookie", "untrusted_cookie=must-not-reach-webview; Path=/")
			writer.Header().Set("X-Request-ID", "request-1")
			_, _ = io.WriteString(writer, `{"data":{"user":{"userId":"user-1","userName":"Ada","email":"ada@example.com"},"tokens":{"accessToken":"access-token","refreshToken":"must-not-reach-renderer","tokenType":"Bearer"}}}`)
		default:
			http.NotFound(writer, request)
		}
	}))
	defer upstream.Close()

	ring := authtest.NewKeyring()
	host, err := newAppHost(http.NotFoundHandler(), upstream.URL, nil, false, "test", AppInfo{}, ring)
	if err != nil {
		t.Fatal(err)
	}
	host.credentialsBlocked.Store(true)
	var openedURL string
	host.SetOpenBrowserURL(func(rawURL string) error {
		openedURL = rawURL
		response, err := http.Get(rawURL)
		if err != nil {
			return err
		}
		defer cleanup.Close(response.Body)
		if response.StatusCode != http.StatusOK {
			t.Fatalf("browser callback status = %d", response.StatusCode)
		}
		return nil
	})

	response := httptest.NewRecorder()
	host.ServeHTTP(response, newJSONRequest(http.MethodPost, hostPrefix+"/auth/desktop/start", `{"providerId":"oidc-main"}`))
	if response.Code != http.StatusOK {
		t.Fatalf("desktop auth status = %d body=%s", response.Code, response.Body.String())
	}
	if openedURL != upstream.URL+"/api/v1/auth/desktop/attempts/"+attemptID+"/start" {
		t.Fatalf("opened URL = %q", openedURL)
	}
	callbackURL, err := url.Parse(redirectURI)
	if err != nil || callbackURL.Hostname() != "127.0.0.1" || !strings.HasPrefix(callbackURL.Path, "/callback/") {
		t.Fatalf("redirect URI = %q, error = %v", redirectURI, err)
	}
	if codeChallenge == "" || exchangedVerifier == "" || auth.CodeChallenge(exchangedVerifier) != codeChallenge {
		t.Fatal("PKCE verifier was not bound to the exchange")
	}
	cookies := response.Result().Cookies()
	if len(cookies) != 2 || response.Header().Get("X-Request-ID") != "request-1" {
		t.Fatalf("desktop auth cookies/request ID = %d / %q", len(cookies), response.Header().Get("X-Request-ID"))
	}
	wantCookiePaths := map[string]string{
		"soha_refresh_token":         "/api/v1/auth",
		"soha_protocol_access_token": "/",
	}
	for _, cookie := range cookies {
		if cookie.Path != wantCookiePaths[cookie.Name] || cookie.Domain != "" || !cookie.HttpOnly || cookie.SameSite != http.SameSiteLaxMode {
			t.Fatalf("unsanitized desktop auth cookie: %#v", cookie)
		}
		delete(wantCookiePaths, cookie.Name)
	}
	if len(wantCookiePaths) != 0 {
		t.Fatalf("missing desktop auth cookies: %#v", wantCookiePaths)
	}
	if !strings.Contains(response.Body.String(), `"accessToken":"access-token"`) || host.credentialsBlocked.Load() {
		t.Fatalf("desktop auth response did not establish the session: %s", response.Body.String())
	}
	if strings.Contains(response.Body.String(), "refreshToken") || strings.Contains(response.Body.String(), "must-not-reach-renderer") {
		t.Fatalf("desktop auth response exposed the refresh token: %s", response.Body.String())
	}
	if scope := host.NativeUIScopeSnapshot(); !scope.Authenticated || scope.UserID != "user-1" || scope.ServerURL != upstream.URL {
		t.Fatalf("provider scope = %+v", scope)
	}
	if stored, err := ring.Get(auth.KeyringService, auth.CredentialAccount(host.target.Load())); err != nil || stored != "refresh" {
		t.Fatal("desktop auth did not persist its refresh credential")
	}
}

func TestAppHostDesktopAuthBrowserFailureClosesLoopbackListener(t *testing.T) {
	redirects := make(chan string, 1)
	upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		var input struct {
			RedirectURI string `json:"redirectUri"`
		}
		if err := json.NewDecoder(request.Body).Decode(&input); err != nil {
			t.Fatal(err)
		}
		redirects <- input.RedirectURI
		writer.WriteHeader(http.StatusCreated)
		_, _ = io.WriteString(writer, `{"data":{"attemptId":"attempt-browser","authorizationUrl":"`+upstreamURL(request)+`/api/v1/auth/desktop/attempts/attempt-browser/start","expiresAt":"2099-01-01T00:00:00Z"}}`)
	}))
	defer upstream.Close()
	host, err := newTestAppHost(http.NotFoundHandler(), upstream.URL, nil, false, "test", AppInfo{})
	if err != nil {
		t.Fatal(err)
	}
	host.SetOpenBrowserURL(func(string) error { return context.Canceled })

	response := httptest.NewRecorder()
	host.ServeHTTP(response, newJSONRequest(http.MethodPost, hostPrefix+"/auth/desktop/start", `{"providerId":"oidc-main"}`))
	if response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), `"code":"desktop_auth_browser_unavailable"`) {
		t.Fatalf("browser failure response=%d %s", response.Code, response.Body.String())
	}
	redirectURI := <-redirects
	if callbackResponse, err := http.Get(redirectURI); err == nil {
		_ = callbackResponse.Body.Close()
		t.Fatal("loopback listener still accepted callbacks after browser failure")
	}
}

func TestAppHostDesktopAuthCancellationClosesLoopbackListener(t *testing.T) {
	redirects := make(chan string, 1)
	upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		var input struct {
			RedirectURI string `json:"redirectUri"`
		}
		if err := json.NewDecoder(request.Body).Decode(&input); err != nil {
			t.Fatal(err)
		}
		redirects <- input.RedirectURI
		writer.WriteHeader(http.StatusCreated)
		_, _ = io.WriteString(writer, `{"data":{"attemptId":"attempt-cancel","authorizationUrl":"`+upstreamURL(request)+`/api/v1/auth/desktop/attempts/attempt-cancel/start","expiresAt":"2099-01-01T00:00:00Z"}}`)
	}))
	defer upstream.Close()
	host, err := newTestAppHost(http.NotFoundHandler(), upstream.URL, nil, false, "test", AppInfo{})
	if err != nil {
		t.Fatal(err)
	}
	opened := make(chan struct{})
	host.SetOpenBrowserURL(func(string) error {
		close(opened)
		return nil
	})

	ctx, cancel := context.WithCancel(context.Background())
	request := newJSONRequest(http.MethodPost, hostPrefix+"/auth/desktop/start", `{"providerId":"oidc-main"}`).WithContext(ctx)
	response := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		defer close(done)
		host.ServeHTTP(response, request)
	}()
	<-opened
	redirectURI := <-redirects
	concurrentResponse := httptest.NewRecorder()
	host.ServeHTTP(concurrentResponse, newJSONRequest(http.MethodPost, hostPrefix+"/auth/desktop/start", `{"providerId":"oidc-main"}`))
	if concurrentResponse.Code != http.StatusConflict || !strings.Contains(concurrentResponse.Body.String(), `"code":"desktop_auth_in_progress"`) {
		t.Fatalf("concurrent desktop auth response=%d %s", concurrentResponse.Code, concurrentResponse.Body.String())
	}
	cancel()
	<-done

	if response.Code != http.StatusRequestTimeout || !strings.Contains(response.Body.String(), `"code":"desktop_auth_cancelled"`) {
		t.Fatalf("cancelled desktop auth response=%d %s", response.Code, response.Body.String())
	}
	if callbackResponse, err := http.Get(redirectURI); err == nil {
		_ = callbackResponse.Body.Close()
		t.Fatal("loopback listener still accepted callbacks after cancellation")
	}
	if !host.desktopAuthMu.TryLock() {
		t.Fatal("desktop auth lock remained held after cancellation")
	}
	host.desktopAuthMu.Unlock()
}

func TestAppHostDesktopAuthTimeoutClosesLoopbackListener(t *testing.T) {
	redirects := make(chan string, 1)
	upstream := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		var input struct {
			RedirectURI string `json:"redirectUri"`
		}
		if err := json.NewDecoder(request.Body).Decode(&input); err != nil {
			t.Fatal(err)
		}
		redirects <- input.RedirectURI
		writer.WriteHeader(http.StatusCreated)
		_, _ = io.WriteString(writer, `{"data":{"attemptId":"attempt-timeout","authorizationUrl":"`+upstreamURL(request)+`/api/v1/auth/desktop/attempts/attempt-timeout/start","expiresAt":"2099-01-01T00:00:00Z"}}`)
	}))
	defer upstream.Close()
	host, err := newTestAppHost(http.NotFoundHandler(), upstream.URL, nil, false, "test", AppInfo{})
	if err != nil {
		t.Fatal(err)
	}
	host.desktopAuthTimeout = 20 * time.Millisecond
	host.SetOpenBrowserURL(func(string) error { return nil })

	response := httptest.NewRecorder()
	host.ServeHTTP(response, newJSONRequest(http.MethodPost, hostPrefix+"/auth/desktop/start", `{"providerId":"oidc-main"}`))
	if response.Code != http.StatusRequestTimeout || !strings.Contains(response.Body.String(), `"code":"desktop_auth_timeout"`) {
		t.Fatalf("timed out desktop auth response=%d %s", response.Code, response.Body.String())
	}
	redirectURI := <-redirects
	if callbackResponse, err := http.Get(redirectURI); err == nil {
		_ = callbackResponse.Body.Close()
		t.Fatal("loopback listener still accepted callbacks after timeout")
	}
	if !host.desktopAuthMu.TryLock() {
		t.Fatal("desktop auth lock remained held after timeout")
	}
	host.desktopAuthMu.Unlock()
}

func upstreamURL(request *http.Request) string {
	return "http://" + request.Host
}
