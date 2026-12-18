package main

import (
	"context"
	"errors"
	"net/http"
	"net/url"

	"github.com/opensoha/soha-connect/internal/auth"
	appconfig "github.com/opensoha/soha-connect/internal/config"
)

func (h *appHost) setServerResolution(
	presetURL string,
	allocatorURL string,
	machineAllocations appconfig.AllocationStore,
	status *appconfig.AllocationStatus,
) {
	h.presetURL = presetURL
	h.hostedAllocatorURL = allocatorURL
	h.machineAllocations = machineAllocations
	h.hostedMu.Lock()
	h.hostedAllocation = status
	h.hostedMu.Unlock()
}

func (h *appHost) setHostedAllocation(status *appconfig.AllocationStatus) {
	h.hostedMu.Lock()
	defer h.hostedMu.Unlock()
	h.hostedAllocation = status
}

var errLoginTargetBusy = errors.New("login server change requires an idle signed-out session")

func (h *appHost) switchLoginTarget(target *url.URL, source string, persist func() error) (*url.URL, error) {
	h.pendingMu.Lock()
	h.sessionMu.Lock()
	defer h.publishNativeUIScope()
	oldTarget, err := h.commitLoginTarget(target, source, persist)
	h.sessionMu.Unlock()
	h.pendingMu.Unlock()
	if err != nil {
		return nil, err
	}
	h.deleteRefreshCredential(oldTarget)
	return oldTarget, nil
}

func (h *appHost) commitLoginTarget(target *url.URL, source string, persist func() error) (*url.URL, error) {
	if h.pending != nil || h.nativeScope.Authenticated {
		return nil, errLoginTargetBusy
	}
	if persist != nil {
		if err := persist(); err != nil {
			return nil, err
		}
	}
	oldTarget := h.target.Load()
	h.target.Store(target)
	h.nativeScope.ServerURL = target.String()
	h.invalidateNativeUIScopeLocked()
	h.credentialsBlocked.Store(true)
	h.stateMu.Lock()
	h.source = source
	h.stateMu.Unlock()
	return oldTarget, nil
}

func writeLoginTargetError(writer http.ResponseWriter, err error) {
	if errors.Is(err, errLoginTargetBusy) {
		writeError(writer, http.StatusConflict, "configuration_busy", "Finish switching servers or sign out before changing the login server")
		return
	}
	writeError(writer, http.StatusInternalServerError, "configuration_write_failed", "Unable to save server configuration")
}

func (h *appHost) handleConnectionReset(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	if h.locked {
		writeError(writer, http.StatusConflict, "configuration_managed", "Server URL is managed by the environment")
		return
	}
	if h.config == nil {
		writeError(writer, http.StatusNotImplemented, "configuration_unavailable", "Server configuration is unavailable")
		return
	}
	if h.hasPendingSwitch() {
		writeError(writer, http.StatusConflict, "switch_pending", "A server switch is already pending")
		return
	}
	var input struct{}
	if err := decodeRequestJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, "invalid_request", "Request body must be an empty JSON object")
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), appconfig.AllocationTimeout)
	defer cancel()
	resolved := appconfig.ResolveServer(appconfig.ServerInput{
		PresetURL:          h.presetURL,
		AllocatorURL:       h.hostedAllocatorURL,
		MachineAllocations: h.machineAllocations,
		Context:            ctx,
		DefaultURL:         appconfig.DefaultServerURL,
	})
	target, err := url.Parse(resolved.ServerURL)
	if err != nil {
		writeError(writer, http.StatusInternalServerError, "configuration_invalid", "Default server configuration is invalid")
		return
	}
	oldTarget, err := h.switchLoginTarget(target, resolved.Source, h.config.Delete)
	if err != nil {
		writeLoginTargetError(writer, err)
		return
	}
	h.setHostedAllocation(resolved.HostedAllocation)
	clearAuthCookies(writer, auth.RequiresSecureCookies(oldTarget))
	writeData(writer, http.StatusOK, h.currentState())
}

func (h *appHost) handleConnectionConfigure(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	if h.locked {
		writeError(writer, http.StatusConflict, "configuration_managed", "Server URL is managed by the environment")
		return
	}
	if h.config == nil {
		writeError(writer, http.StatusNotImplemented, "configuration_unavailable", "Server configuration is unavailable")
		return
	}
	if h.hasPendingSwitch() {
		writeError(writer, http.StatusConflict, "switch_pending", "A server switch is already pending")
		return
	}
	var input serverURLRequest
	if err := decodeRequestJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, "invalid_request", "A valid server URL is required")
		return
	}
	normalized, err := appconfig.NormalizeServerURL(input.ServerURL)
	if err != nil {
		writeData(writer, http.StatusUnprocessableEntity, connectionCheck{
			Status: connectionIncompatible,
			Code:   "invalid_server_url",
		})
		return
	}
	target, err := url.Parse(normalized)
	if err != nil {
		writeError(writer, http.StatusBadRequest, "invalid_server_url", "Server URL is invalid")
		return
	}
	oldTarget, err := h.switchLoginTarget(target, appconfig.SourceSaved, func() error {
		return h.config.Save(normalized, true)
	})
	if err != nil {
		writeLoginTargetError(writer, err)
		return
	}
	clearAuthCookies(writer, auth.RequiresSecureCookies(oldTarget))
	writeData(writer, http.StatusOK, h.currentState())
}

func (h *appHost) handleHostedAllocationRetry(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	if h.locked {
		writeError(writer, http.StatusConflict, "configuration_managed", "Server URL is managed by the environment")
		return
	}
	if h.hostedAllocatorURL == "" {
		writeError(writer, http.StatusConflict, "hosted_allocation_disabled", "Hosted allocation is not configured")
		return
	}
	previousTarget := h.target.Load()
	h.stateMu.RLock()
	source := h.source
	h.stateMu.RUnlock()
	if source != appconfig.SourceHosted && source != appconfig.SourceDefault {
		writeError(writer, http.StatusConflict, "hosted_allocation_not_active", "Hosted allocation is not the active server source")
		return
	}
	var input struct{}
	if err := decodeRequestJSON(request, &input); err != nil {
		writeError(writer, http.StatusBadRequest, "invalid_request", "Request body must be an empty JSON object")
		return
	}
	ctx, cancel := context.WithTimeout(request.Context(), appconfig.AllocationTimeout)
	defer cancel()
	alias, status := appconfig.AllocateHostedAlias(ctx, h.machineAllocations, nil, h.hostedAllocatorURL)
	if status.Status != appconfig.AllocationResolved {
		h.setHostedAllocation(&status)
		writeData(writer, http.StatusOK, h.currentState())
		return
	}
	target, err := url.Parse(appconfig.HostedServerURL(alias))
	if err != nil {
		writeError(writer, http.StatusInternalServerError, "hosted_allocation_invalid", "Allocated server URL is invalid")
		return
	}
	oldTarget, err := h.switchLoginTarget(target, appconfig.SourceHosted, func() error {
		if h.target.Load() != previousTarget {
			return errLoginTargetBusy
		}
		return nil
	})
	if err != nil {
		writeLoginTargetError(writer, err)
		return
	}
	h.setHostedAllocation(&status)
	clearAuthCookies(writer, auth.RequiresSecureCookies(oldTarget))
	writeData(writer, http.StatusOK, h.currentState())
}
