package endpointservice

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net"
	"net/netip"
	"slices"
	"strings"
	"time"
)

const (
	vpnLifecycleInterval = 2 * time.Second
	vpnDisconnectedGrace = 45 * time.Second
)

type vpnLifecycleObservation struct {
	sessionID   string
	fingerprint string
	reason      string
}

func (observation *vpnLifecycleObservation) observe(sessionID, fingerprint string, gap time.Duration, err error) {
	if observation.sessionID != sessionID {
		*observation = vpnLifecycleObservation{sessionID: sessionID}
	}
	if sessionID == "" || observation.reason != "" {
		return
	}
	switch {
	case gap > 10*time.Second || gap < 0:
		observation.reason = "system_resume_requires_reconnect"
	case err != nil:
		observation.reason = "network_state_unavailable"
	case observation.fingerprint != "" && fingerprint != observation.fingerprint:
		observation.reason = "network_changed_requires_reconnect"
	}
	observation.fingerprint = fingerprint
}

func (manager *Manager) watchNetworkLifecycle(ctx context.Context) {
	ticker := time.NewTicker(vpnLifecycleInterval)
	defer ticker.Stop()
	var observation vpnLifecycleObservation
	last := time.Now().UnixNano()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		now := time.Now().UnixNano()
		gap := time.Duration(now - last)
		last = now
		manager.stateMu.RLock()
		sessionID := manager.status.SessionID
		manager.stateMu.RUnlock()
		if sessionID == "" {
			observation = vpnLifecycleObservation{}
			continue
		}
		fingerprint, err := uplinkFingerprint()
		observation.observe(sessionID, fingerprint, gap, err)
		manager.checkNetworkLifecycle(ctx, &observation)
	}
}

func (manager *Manager) checkNetworkLifecycle(ctx context.Context, observation *vpnLifecycleObservation) {
	if ctx.Err() != nil || !manager.operationMu.TryLock() {
		return
	}
	defer manager.operationMu.Unlock()
	manager.stateMu.RLock()
	currentSession, cleanupReason := manager.status.SessionID, manager.cleanupReason
	manager.stateMu.RUnlock()
	if currentSession == "" || currentSession != observation.sessionID {
		return
	}
	reason := observation.reason
	if cleanupReason != "" {
		// The normal control cycle owns all other cleanup reasons, including logout.
		if !recoverableVPNFailure(cleanupReason) {
			return
		}
		reason = cleanupReason
	}
	if reason == "" && manager.options.CheckVPNHealth != nil {
		check, cancel := context.WithTimeout(ctx, 5*time.Second)
		err := manager.options.CheckVPNHealth(check)
		cancel()
		if err != nil && ctx.Err() == nil {
			reason = "vpn_health_changed"
		}
	}
	if reason == "" && manager.vpnPathsDisconnected() {
		reason = "vpn_health_changed"
	}
	if reason == "" || ctx.Err() != nil {
		return
	}
	cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), shutdownTimeout)
	defer cancel()
	_, _ = manager.disconnectLocked(cleanup, reason)
}

func (manager *Manager) vpnPathsDisconnected() bool {
	runtime, ok := manager.executor.(interface{ PathReadback() *WireGuardPathReadback })
	if !ok {
		return false
	}
	paths := runtime.PathReadback()
	if paths == nil || len(paths.Observations) == 0 {
		return false
	}
	now := manager.now().UTC()
	// Give the peer controller time to restore direct or relay connectivity before replacing the session.
	for _, path := range paths.Observations {
		if path.Mode != "disconnected" || path.ObservedAt.IsZero() || now.Sub(path.ObservedAt) < vpnDisconnectedGrace {
			return false
		}
	}
	return true
}

func uplinkFingerprint() (string, error) {
	interfaces, err := net.Interfaces()
	if err != nil {
		return "", err
	}
	values := []string{}
	for _, adapter := range interfaces {
		name := strings.ToLower(adapter.Name)
		if adapter.Flags&net.FlagUp == 0 || adapter.Flags&net.FlagLoopback != 0 || name == strings.ToLower(endpointInterfaceName) || name == "sohamihomo" || strings.HasPrefix(name, "utun") {
			continue
		}
		addresses, err := adapter.Addrs()
		if err != nil {
			return "", err
		}
		for _, raw := range addresses {
			prefix, err := netip.ParsePrefix(raw.String())
			if err == nil && prefix.Addr().IsGlobalUnicast() {
				values = append(values, fmt.Sprintf("%d/%s/%s", adapter.Index, adapter.HardwareAddr, prefix))
			}
		}
	}
	slices.Sort(values)
	return fmt.Sprintf("%x", sha256.Sum256([]byte(strings.Join(values, "\n")))), nil
}
