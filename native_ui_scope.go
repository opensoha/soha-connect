package main

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/opensoha/soha-connect/internal/auth"
	"github.com/opensoha/soha-connect/internal/endpointservice"
	"github.com/opensoha/soha-connect/internal/logging"
)

type nativeUIScope = endpointservice.NativeUIScope
type nativeUIScopeSink interface {
	setNativeUIScope(context.Context, nativeUIScope) error
}
type authGenerationContextKey struct{}

var nativeEpochOnce sync.Once
var nativeEpoch string
var nativeEpochError error

func nativeUIProcessEpoch() (string, error) {
	nativeEpochOnce.Do(func() { nativeEpoch, nativeEpochError = auth.RandomToken(24) })
	return nativeEpoch, nativeEpochError
}

func authRequestGeneration(request *http.Request) uint64 {
	generation, _ := request.Context().Value(authGenerationContextKey{}).(uint64)
	return generation
}

// sessionMu owns scope and the credential generation as one authentication state.
func (h *appHost) advanceNativeUIScopeGenerationLocked() {
	h.nativeScope.Generation++
	if h.cancelSoftwareInstall != nil {
		h.cancelSoftwareInstall()
		h.cancelSoftwareInstall = nil
		h.softwareInstallCtx = nil
	}
}

func (h *appHost) invalidateNativeUIScopeLocked() {
	h.advanceNativeUIScopeGenerationLocked()
	h.nativeScope.UserID = ""
	h.nativeScope.SessionID = ""
	h.nativeScope.Authenticated = false
}

func (h *appHost) setAuthenticatedNativeUIScopeLocked(target *url.URL, scope auth.ResponseScope) {
	h.nativeScope.ServerURL = target.String()
	h.nativeScope.UserID = scope.UserID
	h.nativeScope.SessionID = scope.SessionID
	h.nativeScope.Authenticated = scope.UserID != ""
}

func (h *appHost) nativeUIScopeSnapshot() nativeUIScope {
	h.sessionMu.Lock()
	defer h.sessionMu.Unlock()
	return h.nativeScope
}

func (h *appHost) releaseNativeUIScope(runtimeAPI *appRuntime) error {
	h.sessionMu.Lock()
	if h.nativeScope.Generation == ^uint64(0) {
		h.sessionMu.Unlock()
		return errors.New("native scope generation exhausted")
	}
	h.invalidateNativeUIScopeLocked()
	scope := h.nativeScope
	h.sessionMu.Unlock()

	// The app context is already cancelled. Allow both admission and interception to release.
	ctx, cancel := context.WithTimeout(context.Background(), 7*time.Second)
	defer cancel()
	return runtimeAPI.setNativeUIScope(ctx, scope)
}

// The runtime may perform IPC: never call it while holding any host lock.
func (h *appHost) publishNativeUIScope() {
	scope := h.nativeUIScopeSnapshot()
	h.nativeMu.RLock()
	sink, ok := h.runtimeAPI.(nativeUIScopeSink)
	h.nativeMu.RUnlock()
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if err := sink.setNativeUIScope(ctx, scope); err != nil {
		logging.Log.Warn("native UI scope notification failed", "component", "session", "event", "app.session.native_scope_failed", "error_type", logging.ErrorType(err))
	}
}
