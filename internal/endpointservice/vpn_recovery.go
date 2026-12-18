package endpointservice

import (
	"context"
	"errors"
	"net"
	"net/http"
	"time"
)

type vpnRecoveryCandidate struct {
	sessionID         string
	profileID         string
	previousGatewayID string
	reason            string
	until             time.Time
	login             NativeUIScope
}

func recoverableVPNFailure(reason string) bool {
	switch reason {
	case "network_changed_requires_reconnect", "system_resume_requires_reconnect", "network_state_unavailable",
		"vpn_health_changed", "vpn_tunnel_unhealthy", "endpoint_readback_mismatch", "endpoint_apply_failed", "ui_presence_lost":
		return true
	}
	return false
}

func (manager *Manager) currentVPNLogin() NativeUIScope {
	if !manager.options.RequireManagedLogin {
		return NativeUIScope{}
	}
	presence := manager.options.UIPresence.strict
	presence.mu.Lock()
	defer presence.mu.Unlock()
	return presence.current
}

func (manager *Manager) sameVPNLogin(scope NativeUIScope) bool {
	return !manager.options.RequireManagedLogin || scope.Authenticated && manager.currentVPNLogin() == scope
}

func (manager *Manager) vpnRecoveryValid(recovery vpnRecoveryCandidate, now time.Time) bool {
	return recovery.sessionID != "" && recovery.until.After(now) && manager.sameVPNLogin(recovery.login) &&
		(!manager.options.RequireManagedLogin || manager.options.ManagedCredentialExpiry().After(now)) &&
		(manager.options.ManagedCredentialsReleased == nil || !manager.options.ManagedCredentialsReleased())
}

func (manager *Manager) vpnRecoveryAvailable(recovery vpnRecoveryCandidate) bool {
	now := manager.now().UTC()
	return manager.vpnRecoveryValid(recovery, now) && (!manager.options.RequireManagedLogin || manager.hasManagedLogin(now))
}

func (manager *Manager) updateVPNRecoveryLocked(reason string) {
	status := manager.status
	if !recoverableVPNFailure(reason) || status.SessionID == "" || status.ProfileID == "" ||
		!status.FailoverOnDisconnect || status.ConnectedAt == nil || !manager.sameVPNLogin(manager.vpnLoginScope) {
		manager.vpnRecovery = vpnRecoveryCandidate{}
		return
	}
	if manager.vpnRecovery.sessionID == status.SessionID {
		return
	}
	until := manager.sessionUntil
	if status.ValidUntil.Before(until) {
		until = status.ValidUntil
	}
	if until.After(manager.now().UTC()) {
		manager.vpnRecovery = vpnRecoveryCandidate{sessionID: status.SessionID, profileID: status.ProfileID, previousGatewayID: status.GatewayID, reason: reason, until: until, login: manager.vpnLoginScope}
	}
}

func retryableVPNPrepare(err error) bool {
	var response *RuntimeHTTPError
	if errors.As(err, &response) {
		return response.StatusCode == http.StatusTooManyRequests || response.StatusCode >= http.StatusInternalServerError
	}
	var networkErr net.Error
	return errors.As(err, &networkErr) || errors.Is(err, context.DeadlineExceeded)
}
