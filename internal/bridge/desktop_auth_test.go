package bridge

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/opensoha/soha-connect/internal/auth"
	authtest "github.com/opensoha/soha-connect/internal/auth/authtest"
	"github.com/opensoha/soha-connect/internal/cleanup"
	"github.com/opensoha/soha-connect/internal/endpointservice"
)

func TestAppHostDesktopAuthCompletesThroughSystemBrowser(t *testing.T) {
	t.Run("JSON", func(t *testing.T) { testDesktopLogin(t, false) })
	t.Run("legacy cookies and JSON", func(t *testing.T) { testDesktopLogin(t, true) })
}

func testDesktopLogin(t *testing.T, legacy bool) {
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
			if legacy {
				writer.Header().Add("Set-Cookie", "soha_refresh_token=private-refresh; Path=/wrong; Domain=example.com; SameSite=Strict")
				writer.Header().Add("Set-Cookie", "soha_protocol_access_token=access-token; Path=/wrong; SameSite=None")
				writer.Header().Add("Set-Cookie", "untrusted_cookie=must-not-reach-webview; Path=/")
			}
			writer.Header().Set("X-Request-ID", "request-1")
			_, _ = io.WriteString(writer, `{"data":{"user":{"userId":"user-1","userName":"Ada","email":"ada@example.com"},"tokens":{"accessToken":"access-token","refreshToken":"private-refresh","sessionId":"session-1","tokenType":"Bearer"}}}`)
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
	var admitted nativeUIScope
	host.setRuntimeAPI(&appRuntime{
		networkAdmissionScopeCall: func(_ context.Context, scope nativeUIScope) error { admitted = scope; return nil },
		networkUIScopeCall: func(context.Context, nativeUIScope) (endpointservice.InterceptionStatus, error) {
			return endpointservice.InterceptionStatus{}, nil
		},
	})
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
	if response.Header().Get("X-Request-ID") != "request-1" {
		t.Fatal("missing request ID")
	}
	if legacy {
		if len(cookies) != 2 {
			t.Fatal("missing legacy credentials")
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
	} else {
		if len(cookies) == 0 {
			t.Fatal("previous browser credentials were not cleared")
		}
		for _, cookie := range cookies {
			if cookie.Value != "" || cookie.MaxAge >= 0 {
				t.Fatal("JSON login planted a browser credential")
			}
		}
	}
	if !strings.Contains(response.Body.String(), `"accessToken":"access-token"`) || host.credentialsBlocked.Load() {
		t.Fatalf("desktop auth response did not establish the session: %s", response.Body.String())
	}
	if strings.Contains(response.Body.String(), "refreshToken") || strings.Contains(response.Body.String(), "private-refresh") || strings.Contains(response.Body.String(), "session-1") {
		t.Fatalf("desktop auth response exposed the refresh token: %s", response.Body.String())
	}
	if scope := host.NativeUIScopeSnapshot(); !scope.Authenticated || scope.UserID != "user-1" || scope.ServerURL != upstream.URL || scope.SessionID != "session-1" || admitted != scope {
		t.Fatalf("provider scope = %+v", scope)
	}
	if stored, err := ring.Get(auth.KeyringService, auth.CredentialAccount(host.target.Load())); err != nil || stored != "private-refresh" {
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

func TestProxiedDesktopExchangeUsesNativeRefresh(t *testing.T) {
	const path = "/api/v1/auth/desktop/attempts/example/exchange"
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case path:
			if r.Header.Get("X-Fixture") == "conflict" {
				w.Header().Add("Set-Cookie", auth.RefreshCookieName+"=different; HttpOnly")
				w.Header().Add("Set-Cookie", auth.ProtocolAccessCookieName+"=access; HttpOnly")
			}
			_, _ = io.WriteString(w, `{"data":{"user":{"userId":"member"},"tokens":{"accessToken":"access","refreshToken":"native-only","sessionId":"session-A"}}}`)
		case "/api/v1/auth/refresh":
			if auth.RequestRefreshToken(r) != "native-only" {
				t.Error("refresh did not use the exchanged credential")
			}
			w.Header().Add("Set-Cookie", auth.RefreshCookieName+"=rotated; HttpOnly")
			_, _ = io.WriteString(w, `{"data":{"user":{"userId":"member"},"tokens":{"accessToken":"new-access","sessionId":"session-A"}}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()
	ring := authtest.NewKeyring()
	host, err := newAppHost(http.NotFoundHandler(), upstream.URL, nil, false, "test", AppInfo{}, ring)
	if err != nil {
		t.Fatal(err)
	}
	before := host.NativeUIScopeSnapshot()
	req := newJSONRequest(http.MethodPost, path, "{}")
	req.Header.Set("X-Fixture", "conflict")
	rejected := httptest.NewRecorder()
	host.ServeHTTP(rejected, req)
	if rejected.Code != http.StatusBadGateway || host.NativeUIScopeSnapshot() != before || len(rejected.Result().Cookies()) != 0 {
		t.Fatal("conflicting credentials changed the session")
	}
	if _, err := ring.Get(auth.KeyringService, upstream.URL); !errors.Is(err, errTestKeyringNotFound) {
		t.Fatal("conflicting refresh credential was stored")
	}
	login := httptest.NewRecorder()
	host.ServeHTTP(login, newJSONRequest(http.MethodPost, path, "{}"))
	if login.Code != http.StatusOK || strings.Contains(login.Body.String(), "native-only") || strings.Contains(login.Body.String(), "session-A") || login.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("proxied login did not return a sanitized session")
	}
	scope := host.NativeUIScopeSnapshot()
	if !scope.Authenticated || scope.SessionID != "session-A" || scope.UserID != "member" || scope.Generation != before.Generation+1 {
		t.Fatal("invalid desktop identity")
	}
	refresh := httptest.NewRecorder()
	host.ServeHTTP(refresh, newJSONRequest(http.MethodPost, "/api/v1/auth/refresh", "{}"))
	if refresh.Code != http.StatusOK || host.NativeUIScopeSnapshot() != scope {
		t.Fatal("refresh lost desktop identity")
	}
	if value, err := ring.Get(auth.KeyringService, upstream.URL); err != nil || value != "rotated" {
		t.Fatal("refresh credential did not rotate")
	}
}

func TestAppHostDeviceCodeFallbackFlow(t *testing.T) {
	polls := 0
	var createdClientID string
	var createdChallenge string
	var cancelled bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/auth/cli/device-authorizations":
			var body struct {
				ClientID      string `json:"clientId"`
				CodeChallenge string `json:"codeChallenge"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			createdClientID = body.ClientID
			createdChallenge = body.CodeChallenge
			_, _ = io.WriteString(w, `{"data":{"grantId":"grant-1","deviceCode":"dev-1","userCode":"123456","verificationUri":"`+upstreamURL(r)+`/auth/device#handle=abc&client=soha-connect","expiresIn":600,"interval":1}}`)
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/auth/cli/device-token":
			polls++
			if polls == 1 {
				w.Header().Set("Retry-After", "1")
				w.WriteHeader(http.StatusConflict)
				_, _ = io.WriteString(w, `{"error":{"code":"authorization_pending","message":"authorization_pending"}}`)
				return
			}
			_, _ = io.WriteString(w, `{"data":{"user":{"userId":"user-dev","userName":"Dev","email":"dev@example.com"},"tokens":{"accessToken":"access-dev","refreshToken":"refresh-dev","sessionId":"sess-dev","tokenType":"Bearer"}}}`)
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/auth/cli/device-authorizations/cancel":
			cancelled = true
			w.WriteHeader(http.StatusOK)
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()

	ring := authtest.NewKeyring()
	host, err := newAppHost(http.NotFoundHandler(), upstream.URL, nil, false, "test", AppInfo{Hostname: "mac-test", Version: "0.2.0"}, ring)
	if err != nil {
		t.Fatal(err)
	}
	var openedURI string
	host.SetOpenBrowserURL(func(rawURL string) error {
		openedURI = rawURL
		return nil
	})

	startRec := httptest.NewRecorder()
	host.ServeHTTP(startRec, newJSONRequest(http.MethodPost, hostPrefix+"/auth/device/start", `{}`))
	if startRec.Code != http.StatusOK || createdClientID != "soha-connect" || createdChallenge == "" {
		t.Fatalf("device start code=%d client=%q body=%s", startRec.Code, createdClientID, startRec.Body.String())
	}
	if !strings.Contains(openedURI, "client=soha-connect") || strings.Contains(startRec.Body.String(), "dev-1") {
		t.Fatalf("unexpected device start response: uri=%q body=%s", openedURI, startRec.Body.String())
	}

	poll1 := httptest.NewRecorder()
	host.ServeHTTP(poll1, newJSONRequest(http.MethodPost, hostPrefix+"/auth/device/poll", `{"grantId":"grant-1"}`))
	if poll1.Code != http.StatusOK || !strings.Contains(poll1.Body.String(), `"status":"pending"`) {
		t.Fatalf("poll1 code=%d body=%s", poll1.Code, poll1.Body.String())
	}

	poll2 := httptest.NewRecorder()
	host.ServeHTTP(poll2, newJSONRequest(http.MethodPost, hostPrefix+"/auth/device/poll", `{"grantId":"grant-1"}`))
	if poll2.Code != http.StatusOK || !strings.Contains(poll2.Body.String(), `"status":"authenticated"`) || strings.Contains(poll2.Body.String(), "refresh-dev") {
		t.Fatalf("poll2 code=%d body=%s", poll2.Code, poll2.Body.String())
	}
	if !host.NativeUIScopeSnapshot().Authenticated || host.NativeUIScopeSnapshot().UserID != "user-dev" {
		t.Fatalf("host not authenticated after device poll: %+v", host.NativeUIScopeSnapshot())
	}

	// Cancel path
	start2 := httptest.NewRecorder()
	host.ServeHTTP(start2, newJSONRequest(http.MethodPost, hostPrefix+"/auth/device/start", `{}`))
	if start2.Code != http.StatusOK {
		t.Fatalf("start2 code=%d", start2.Code)
	}
	cancelRec := httptest.NewRecorder()
	host.ServeHTTP(cancelRec, newJSONRequest(http.MethodPost, hostPrefix+"/auth/device/cancel", `{"grantId":"grant-1"}`))
	if cancelRec.Code != http.StatusOK || !cancelled {
		t.Fatalf("cancel code=%d cancelled=%v", cancelRec.Code, cancelled)
	}
}

type waitingDeviceAuthScopeSink struct {
	http.Handler
	started chan<- struct{}
	release <-chan struct{}
}

func (s waitingDeviceAuthScopeSink) setNativeUIScope(ctx context.Context, _ nativeUIScope) error {
	close(s.started)
	select {
	case <-s.release:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func TestAppHostDevicePollRespectsGrantChanges(t *testing.T) {
	for _, change := range []string{"cancelled", "replaced", "expired", "committed"} {
		t.Run(change, func(t *testing.T) {
			pollStarted := make(chan struct{})
			pollReleased := make(chan struct{})
			releasePoll := sync.OnceFunc(func() { close(pollReleased) })
			var upstreamCanceled atomic.Bool
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/api/v1/auth/cli/device-authorizations":
					_, _ = io.WriteString(w, `{"data":{"grantId":"grant-1","deviceCode":"dev-1","userCode":"123456","verificationUri":"`+upstreamURL(r)+`/auth/device","expiresIn":600,"interval":1}}`)
				case "/api/v1/auth/cli/device-token":
					if change != "committed" {
						close(pollStarted)
						<-pollReleased
					}
					_, _ = io.WriteString(w, `{"data":{"user":{"userId":"user-dev","userName":"Dev","email":"dev@example.com"},"tokens":{"accessToken":"access-dev","refreshToken":"refresh-dev","sessionId":"sess-dev","tokenType":"Bearer"}}}`)
				case "/api/v1/auth/cli/device-authorizations/cancel":
					upstreamCanceled.Store(true)
					w.WriteHeader(http.StatusOK)
				default:
					http.NotFound(w, r)
				}
			}))
			defer upstream.Close()
			defer releasePoll()

			ring := authtest.NewKeyring()
			host, err := newAppHost(http.NotFoundHandler(), upstream.URL, nil, false, "test", AppInfo{}, ring)
			if err != nil {
				t.Fatal(err)
			}
			if change == "committed" {
				host.setRuntimeAPI(waitingDeviceAuthScopeSink{Handler: http.NotFoundHandler(), started: pollStarted, release: pollReleased})
			}
			start := func() {
				t.Helper()
				rec := httptest.NewRecorder()
				host.ServeHTTP(rec, newJSONRequest(http.MethodPost, hostPrefix+"/auth/device/start", `{}`))
				if rec.Code != http.StatusOK {
					t.Fatalf("start device grant: %d %s", rec.Code, rec.Body.String())
				}
			}
			start()
			pollRec := httptest.NewRecorder()
			pollDone := make(chan struct{})
			go func() {
				defer close(pollDone)
				host.ServeHTTP(pollRec, newJSONRequest(http.MethodPost, hostPrefix+"/auth/device/poll", `{"grantId":"grant-1"}`))
			}()
			select {
			case <-pollStarted:
			case <-time.After(3 * time.Second):
				t.Fatal("upstream poll did not start")
			}

			switch change {
			case "cancelled", "committed":
				rec := httptest.NewRecorder()
				host.ServeHTTP(rec, newJSONRequest(http.MethodPost, hostPrefix+"/auth/device/cancel", `{"grantId":"grant-1"}`))
				var response struct {
					Data struct {
						OK *bool `json:"ok"`
					} `json:"data"`
				}
				wantCanceled := change == "cancelled"
				if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &response) != nil ||
					response.Data.OK == nil || *response.Data.OK != wantCanceled || upstreamCanceled.Load() != wantCanceled {
					t.Fatalf("cancel device grant: %d %s", rec.Code, rec.Body.String())
				}
			case "replaced":
				start()
			case "expired":
				host.sessionMu.Lock()
				host.pendingDeviceGrant.expiresAt = time.Now().Add(-time.Second)
				host.sessionMu.Unlock()
			}
			releasePoll()
			select {
			case <-pollDone:
			case <-time.After(3 * time.Second):
				t.Fatal("upstream poll did not finish")
			}
			if change == "committed" {
				if pollRec.Code != http.StatusOK || !strings.Contains(pollRec.Body.String(), `"status":"authenticated"`) ||
					!host.NativeUIScopeSnapshot().Authenticated {
					t.Fatalf("committed poll after cancel attempt: %d %s", pollRec.Code, pollRec.Body.String())
				}
				if token, err := ring.Get(auth.KeyringService, upstream.URL); err != nil || token != "refresh-dev" {
					t.Fatal("late cancel changed committed credentials")
				}
				return
			}
			if pollRec.Code != http.StatusNotFound || !strings.Contains(pollRec.Body.String(), "device_grant_not_found") {
				t.Fatalf("late poll: %d %s", pollRec.Code, pollRec.Body.String())
			}
			if host.NativeUIScopeSnapshot().Authenticated {
				t.Fatal("late poll authenticated the native session")
			}
			if token, _ := ring.Get(auth.KeyringService, upstream.URL); token != "" {
				t.Fatal("late poll wrote a refresh credential")
			}
			if change == "replaced" && host.pendingDeviceGrant == nil {
				t.Fatal("late poll cleared the replacement grant")
			}
		})
	}
}
