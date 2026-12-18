package bridge

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/opensoha/soha-connect/internal/auth"
)

type desktopAuthStartRequest struct {
	ProviderID string `json:"providerId"`
}

func (h *Host) handleDesktopAuth(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	var input desktopAuthStartRequest
	if err := decodeRequestJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, "invalid_request", "A desktop login provider is required")
		return
	}
	providerID := strings.TrimSpace(input.ProviderID)
	if providerID == "" || providerID != input.ProviderID || len(providerID) > 128 {
		writeError(writer, http.StatusBadRequest, "invalid_request", "A desktop login provider is required")
		return
	}
	if !h.desktopAuthMu.TryLock() {
		writeError(writer, http.StatusConflict, "desktop_auth_in_progress", "Another desktop login is already in progress")
		return
	}
	defer h.desktopAuthMu.Unlock()
	h.sessionMu.Lock()
	target, generation := h.target.Load(), h.nativeScope.Generation
	h.sessionMu.Unlock()
	if h.hasPendingSwitch() {
		writeError(writer, http.StatusServiceUnavailable, "server_switch_pending", "Server switch is pending")
		return
	}

	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		writeError(writer, http.StatusServiceUnavailable, "desktop_auth_listener_unavailable", "Unable to start the desktop login callback")
		return
	}
	callbackPathToken, err := auth.RandomToken(24)
	if err != nil {
		_ = listener.Close()
		writeError(writer, http.StatusServiceUnavailable, "desktop_auth_unavailable", "Unable to prepare desktop login")
		return
	}
	codeVerifier, err := auth.RandomToken(32)
	if err != nil {
		_ = listener.Close()
		writeError(writer, http.StatusServiceUnavailable, "desktop_auth_unavailable", "Unable to prepare desktop login")
		return
	}
	callbackPath := "/callback/" + callbackPathToken
	redirectURI := fmt.Sprintf("http://127.0.0.1:%d%s", listener.Addr().(*net.TCPAddr).Port, callbackPath)
	attempt, actionErr := auth.CreateAttempt(request.Context(), h.client, target, providerID, redirectURI, codeVerifier)
	if actionErr != nil {
		_ = listener.Close()
		writeDesktopAuthError(writer, actionErr)
		return
	}
	authorizationURL, err := auth.ValidateAuthorizationURL(target, attempt.AttemptID, attempt.AuthorizationURL)
	if err != nil {
		_ = listener.Close()
		writeError(writer, http.StatusBadGateway, "desktop_auth_contract_mismatch", "Soha Server returned an invalid desktop login URL")
		return
	}

	callbacks := make(chan auth.Callback, 1)
	serveErrors := make(chan struct{}, 1)
	callbackServer := &http.Server{
		Handler:           auth.NewCallbackHandler(callbackPath, attempt.AttemptID, callbacks),
		ReadHeaderTimeout: 3 * time.Second,
		IdleTimeout:       3 * time.Second,
	}
	go func() {
		if err := callbackServer.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serveErrors <- struct{}{}
		}
	}()
	defer func() {
		shutdownContext, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		_ = callbackServer.Shutdown(shutdownContext)
	}()

	h.nativeMu.RLock()
	openBrowser := h.openBrowserURL
	h.nativeMu.RUnlock()
	if openBrowser == nil || openBrowser(authorizationURL) != nil {
		writeError(writer, http.StatusServiceUnavailable, "desktop_auth_browser_unavailable", "Unable to open the system browser")
		return
	}

	wait := time.Until(attempt.ExpiresAt)
	if wait <= 0 || wait > h.desktopAuthTimeout {
		wait = h.desktopAuthTimeout
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()

	select {
	case callback := <-callbacks:
		if target != h.target.Load() {
			writeError(writer, http.StatusConflict, "desktop_auth_server_changed", "Soha Server changed during desktop login")
			return
		}
		exchange, actionErr := auth.ExchangeCode(request.Context(), h.client, target, callback, codeVerifier, generation)
		if actionErr != nil {
			writeDesktopAuthError(writer, actionErr)
			return
		}
		if !h.markAuthenticated(target, exchange.RefreshToken, exchange.Scope) {
			writeError(writer, http.StatusConflict, "desktop_auth_server_changed", "Soha Server changed during desktop login")
			return
		}
		setDesktopCookies(writer.Header(), exchange.Cookies, auth.RequiresSecureCookies(target))
		if exchange.RequestID != "" {
			writer.Header().Set("X-Request-ID", exchange.RequestID)
		}
		writer.Header().Set("Content-Type", "application/json")
		writer.Header().Set("Cache-Control", "no-store")
		writer.WriteHeader(http.StatusOK)
		_, _ = writer.Write(exchange.Body)
	case <-timer.C:
		writeError(writer, http.StatusRequestTimeout, "desktop_auth_timeout", "Desktop login timed out")
	case <-request.Context().Done():
		writeError(writer, http.StatusRequestTimeout, "desktop_auth_cancelled", "Desktop login was cancelled")
	case <-serveErrors:
		writeError(writer, http.StatusServiceUnavailable, "desktop_auth_listener_unavailable", "Desktop login callback stopped unexpectedly")
	}
}

func writeDesktopAuthError(writer http.ResponseWriter, err *auth.DesktopError) {
	writeError(writer, err.Status, err.Code, err.Message)
}

func setDesktopCookies(header http.Header, cookies []string, secure bool) {
	header.Del("Set-Cookie")
	if len(cookies) == 0 {
		// A previous browser cookie would otherwise take precedence over the new keyring entry.
		clearAuthCookieHeaders(header, secure)
		return
	}
	for _, cookie := range cookies {
		header.Add("Set-Cookie", cookie)
	}
}
