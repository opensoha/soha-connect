package endpointservice

import (
	"context"
	"errors"
	"slices"
	"time"
)

var errVPNSelectionNetworkChanged = errors.New("VPN underlay changed during gateway selection")

type ManagedVPNControl interface {
	PrepareManagedVPN(context.Context, VPNManagedConnectRequest) (VPNManagedPrepareResult, error)
	ProbeVPN(context.Context, VPNManagedPrepareResult) (VPNProbeBatch, error)
	ConnectManagedVPN(context.Context, VPNManagedConnectRequest) (VPNManagedConnectResult, error)
}

func (manager *Manager) connectManaged(ctx context.Context, input ConnectInput) (Status, error) {
	manager.operationMu.Lock()
	defer manager.operationMu.Unlock()
	if input.SiteID != "" || input.NetworkSpaceID != "" || input.GatewayID != "" || input.Mode != "" || len(input.ResourceIDs) > 0 || input.AccessGrantID != "" || input.AccessGrantToken != "" {
		return manager.Status(), errors.New("managed VPN does not accept local scope overrides")
	}
	request := VPNManagedConnectRequest{RequestID: input.RequestID, IntentID: input.IntentID, IntentToken: input.IntentToken}
	if request.RequestID == "" {
		request.RequestID = randomID()
	}
	if !validManagedRequest(request) {
		return manager.Status(), errors.New("invalid managed VPN intent")
	}
	control, ok := manager.control.(ManagedVPNControl)
	if !ok {
		return manager.Status(), errors.New("managed VPN runtime is unavailable")
	}
	manager.stateMu.RLock()
	active, cleanup := manager.status.SessionID != "", manager.cleanupReason != ""
	recovery := manager.vpnRecovery
	manager.stateMu.RUnlock()
	if active || cleanup {
		return manager.Status(), errors.New("disconnect and finish cleanup before reconnecting")
	}
	login := manager.currentVPNLogin()
	if manager.options.RequireManagedLogin && (!manager.hasManagedLogin(manager.now().UTC()) || !manager.sameVPNLogin(login)) {
		return manager.Status(), errors.New("managed VPN login is unavailable")
	}
	if input.RecoverySessionID != "" && (input.RecoverySessionID != recovery.sessionID || !manager.vpnRecoveryAvailable(recovery)) {
		return manager.Status(), errors.New("VPN recovery is no longer available")
	}
	manager.update(func(status *Status) {
		manager.vpnRecovery = vpnRecoveryCandidate{}
		status.State, status.Phase, status.Diagnostic = StateConnecting, "preparing", ""
		status.ProbeResults, status.ProbeMeasuredAt = nil, nil
	})
	prepared, err := control.PrepareManagedVPN(ctx, request)
	if err != nil {
		manager.degrade("vpn_prepare_failed")
		if input.RecoverySessionID != "" && retryableVPNPrepare(err) && manager.vpnRecoveryAvailable(recovery) {
			manager.update(func(*Status) { manager.vpnRecovery = recovery })
		}
		return manager.Status(), err
	}
	if input.RecoverySessionID != "" && prepared.ProfileID != recovery.profileID {
		manager.degrade("vpn_profile_changed")
		return manager.Status(), errors.New("VPN recovery profile does not match the disconnected session")
	}
	manager.update(func(status *Status) {
		status.ProfileID, status.ProfileRevision, status.Phase = prepared.ProfileID, prepared.ProfileRevision, "measuring"
	})
	request.ProbeBatchID, err = manager.measureVPNOnUplink(ctx, control, prepared)
	if err != nil {
		reason := "vpn_probe_failed"
		if errors.Is(err, errVPNSelectionNetworkChanged) {
			reason = "vpn_network_changed_during_selection"
			if input.RecoverySessionID != "" && manager.vpnRecoveryAvailable(recovery) {
				manager.update(func(*Status) { manager.vpnRecovery = recovery })
			}
		}
		manager.degrade(reason)
		return manager.Status(), err
	}
	if !manager.sameVPNLogin(login) || manager.options.RequireManagedLogin && !manager.hasManagedLogin(manager.now().UTC()) {
		manager.degrade("endpoint_onboarding_login_required")
		return manager.Status(), errors.New("managed VPN login changed during preparation")
	}
	if input.RecoverySessionID != "" && !manager.vpnRecoveryAvailable(recovery) {
		manager.degrade("vpn_recovery_expired")
		return manager.Status(), errors.New("VPN recovery expired during preparation")
	}
	result, err := control.ConnectManagedVPN(ctx, request)
	if err != nil {
		manager.degrade("vpn_connect_failed")
		return manager.Status(), err
	}
	if result.ProfileID != prepared.ProfileID || result.ProfileRevision != prepared.ProfileRevision || result.SelectionPolicyRevision != prepared.SelectionPolicyRevision {
		var revokeErr error
		if result.Decision == "allow" && identifierPattern.MatchString(result.SessionID) {
			if ids := leaseIDs(result.NetworkLeases, result.ResourceLeases); len(ids) > 0 {
				cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
				revokeErr = manager.control.Revoke(cleanupCtx, LeaseRevoke{
					SessionID:   result.SessionID,
					LeaseIDs:    ids,
					ReasonCode:  "vpn_profile_changed",
					EffectiveAt: manager.now().UTC(),
				})
				cancel()
			}
		}
		manager.degrade("vpn_profile_changed")
		return manager.Status(), errors.Join(errors.New("VPN profile changed during selection"), revokeErr)
	}
	manager.update(func(status *Status) {
		status.SiteID, status.NetworkSpaceID, status.Mode, status.ResourceIDs = result.SiteID, result.NetworkSpaceID, result.Mode, result.ResourceIDs
		status.Selection, status.SelectionReason, status.DecisionID = result.Selection, result.SelectionReason, result.DecisionID
		status.FailoverOnDisconnect, status.RetryCooldownSeconds, status.MaxAttempts = result.FailoverOnDisconnect, result.RetryCooldownSeconds, result.MaxAttempts
		status.Phase = "applying"
	})
	status, err := manager.acceptVPNConnection(ctx, result.VPNConnectResult, result.Mode)
	if err != nil {
		return status, err
	}
	connectedAt := manager.now().UTC()
	if !manager.sameVPNLogin(login) || manager.options.RequireManagedLogin && !manager.hasManagedLogin(connectedAt) {
		err := manager.rejectConfiguration(ctx, "endpoint_onboarding_login_required")
		return manager.Status(), err
	}
	manager.update(func(status *Status) {
		manager.vpnLoginScope = login
		status.Phase, status.ConnectedAt = "", &connectedAt
	})
	return manager.Status(), nil
}

func (manager *Manager) measureVPNOnUplink(ctx context.Context, control ManagedVPNControl, prepared VPNManagedPrepareResult) (string, error) {
	if !slices.ContainsFunc(prepared.Descriptors, func(gateway VPNProbeDescriptor) bool { return gateway.URL != "" }) {
		manager.update(func(status *Status) { status.Phase = "selecting" })
		return "", nil
	}
	for range 2 {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		uplink, err := manager.vpnUplink()
		if err != nil {
			continue
		}
		batch, err := control.ProbeVPN(ctx, prepared)
		if err != nil {
			return "", err
		}
		if !manager.sameVPNUplink(uplink) {
			continue
		}
		if err := ctx.Err(); err != nil {
			return "", err
		}
		batchID := ""
		if telemetry, ok := manager.telemetry.(interface {
			VPNProbe(context.Context, VPNProbeBatch) error
		}); ok && len(batch.Results) > 0 {
			if err := telemetry.VPNProbe(ctx, batch); err == nil {
				batchID = batch.BatchID
			}
		}
		if !manager.sameVPNUplink(uplink) {
			continue
		}
		manager.update(func(status *Status) {
			status.Phase = "selecting"
			if len(batch.Results) > 0 {
				status.ProbeResults, status.ProbeMeasuredAt = batch.Results, &batch.WindowEndedAt
			}
		})
		return batchID, nil
	}
	return "", errVPNSelectionNetworkChanged
}

func (manager *Manager) sameVPNUplink(before string) bool {
	now, err := manager.vpnUplink()
	return err == nil && now == before
}

func (manager *Manager) managedConfigurationRevoked(desired ConfigurationDesired) bool {
	manager.stateMu.RLock()
	defer manager.stateMu.RUnlock()
	return manager.status.ProfileID != "" && manager.status.SessionID != "" && desired.WireGuard == nil
}

// Cleanup gets its own bounded context even when a UI request is cancelled.
func (manager *Manager) cleanupFailedVPN(ctx context.Context) error {
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	_, err := manager.disconnectLocked(cleanup, "connect_failed")
	return err
}

func validVPNHandshake(at, now time.Time) bool {
	return !at.IsZero() && !at.After(now.Add(5*time.Second)) && now.Sub(at) <= 3*time.Minute
}
