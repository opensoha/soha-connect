package main

import (
	"errors"
	"net/http"
	"net/url"

	"github.com/opensoha/soha-connect/internal/auth"
	"github.com/opensoha/soha-connect/internal/logging"
	"github.com/zalando/go-keyring"
)

func (h *appHost) injectStoredRefreshCredential(request *http.Request, target *url.URL) {
	if request == nil || target == nil || auth.RequestRefreshToken(request) != "" {
		return
	}
	h.sessionMu.Lock()
	defer h.sessionMu.Unlock()
	if h.credentialsBlocked.Load() || target != h.target.Load() || h.credentialKeyring == nil {
		return
	}
	token, err := h.credentialKeyring.Get(auth.KeyringService, auth.CredentialAccount(target))
	if errors.Is(err, keyring.ErrNotFound) {
		return
	}
	if err != nil {
		logging.Log.Warn("session credential read failed", "component", "session", "event", "app.session.credential_read_failed", "error", err, "error_type", logging.ErrorType(err))
		return
	}
	if token != "" {
		request.AddCookie(&http.Cookie{Name: auth.RefreshCookieName, Value: token})
	}
}

func (h *appHost) replaceRefreshCredentialLocked(target *url.URL, token string) {
	if h.credentialKeyring == nil || target == nil || token == "" {
		return
	}
	account := auth.CredentialAccount(target)
	if err := h.credentialKeyring.Set(auth.KeyringService, account, token); err == nil {
		return
	} else {
		logging.Log.Warn("session credential write failed", "component", "session", "event", "app.session.credential_write_failed", "error", err, "error_type", logging.ErrorType(err))
	}
	if err := h.credentialKeyring.Delete(auth.KeyringService, account); err != nil && !errors.Is(err, keyring.ErrNotFound) {
		logging.Log.Warn("session credential cleanup failed", "component", "session", "event", "app.session.credential_cleanup_failed", "error", err, "error_type", logging.ErrorType(err))
	}
}

func (h *appHost) deleteRefreshCredentialLocked(target *url.URL) {
	if h.credentialKeyring == nil || target == nil {
		return
	}
	if err := h.credentialKeyring.Delete(auth.KeyringService, auth.CredentialAccount(target)); err != nil &&
		!errors.Is(err, keyring.ErrNotFound) {
		logging.Log.Warn("session credential deletion failed", "component", "session", "event", "app.session.credential_delete_failed", "error", err, "error_type", logging.ErrorType(err))
	}
}

func (h *appHost) deleteRefreshCredential(target *url.URL) {
	h.sessionMu.Lock()
	h.deleteRefreshCredentialLocked(target)
	h.sessionMu.Unlock()
}

func (h *appHost) blockSession(target *url.URL, rejectedToken string, generations ...uint64) {
	if target == nil {
		return
	}
	h.sessionMu.Lock()
	defer func() { h.sessionMu.Unlock(); h.publishNativeUIScope() }()
	if target != h.target.Load() || len(generations) > 0 && generations[0] != h.nativeScope.Generation {
		return
	}
	if rejectedToken != "" && h.credentialKeyring != nil {
		stored, err := h.credentialKeyring.Get(auth.KeyringService, auth.CredentialAccount(target))
		if err == nil && stored != "" && !auth.ConstantTimeEqual(stored, rejectedToken) {
			return
		}
		if err != nil && !errors.Is(err, keyring.ErrNotFound) {
			logging.Log.Warn("session credential read failed", "component", "session", "event", "app.session.credential_read_failed", "error", err, "error_type", logging.ErrorType(err))
		}
	}
	h.invalidateNativeUIScopeLocked()
	h.deleteRefreshCredentialLocked(target)
	if h.config != nil {
		if err := h.config.Save(target.String(), true); err != nil {
			logging.Log.Error("cleared session state persistence failed", "component", "session", "event", "app.session.clear_persist_failed", "error", err, "error_type", logging.ErrorType(err))
		}
	}
	h.credentialsBlocked.Store(true)
}

func (h *appHost) markRefreshed(requestTarget *url.URL, previousToken, nextToken string, scopes ...auth.ResponseScope) bool {
	if requestTarget == nil || requestTarget != h.target.Load() {
		return false
	}
	h.sessionMu.Lock()
	defer func() { h.sessionMu.Unlock(); h.publishNativeUIScope() }()
	if requestTarget != h.target.Load() || h.credentialsBlocked.Load() || len(scopes) > 0 && scopes[0].Generation != h.nativeScope.Generation {
		return false
	}
	if previousToken != "" && h.credentialKeyring != nil {
		stored, err := h.credentialKeyring.Get(auth.KeyringService, auth.CredentialAccount(requestTarget))
		if err == nil && stored != "" && !auth.ConstantTimeEqual(stored, previousToken) {
			return false
		}
		if err != nil && !errors.Is(err, keyring.ErrNotFound) {
			logging.Log.Warn("session credential read failed", "component", "session", "event", "app.session.credential_read_failed", "error", err, "error_type", logging.ErrorType(err))
		}
	}
	h.persistAuthenticatedLocked(requestTarget, nextToken)
	if len(scopes) > 0 {
		if h.nativeScope.UserID != scopes[0].UserID || h.nativeScope.SessionID != scopes[0].SessionID || h.nativeScope.Authenticated != (scopes[0].UserID != "") {
			h.advanceNativeUIScopeGenerationLocked()
		}
		h.setAuthenticatedNativeUIScopeLocked(requestTarget, scopes[0])
	}
	return true
}
