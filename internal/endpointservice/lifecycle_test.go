package endpointservice

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/netip"
	"testing"
	"time"
)

func TestVPNLifecycleWaitsForCleanup(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, fingerprint, reason string
		gap                       time.Duration
		healthErr                 error
	}{
		{"uplink change", "second", "network_changed_requires_reconnect", 2 * time.Second, nil},
		{"wake", "first", "system_resume_requires_reconnect", 20 * time.Second, nil},
		{"unexpected tunnel loss", "first", "vpn_health_changed", 2 * time.Second, errors.New("missing interface")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			manager, control, _ := vpnLifecycleFixture(t)
			manager.options.CheckVPNHealth = func(context.Context) error { return tc.healthErr }
			observed := vpnLifecycleObservation{}
			observed.observe("old-session", "first", 2*time.Second, nil)
			observed.observe("old-session", tc.fingerprint, tc.gap, nil)
			ctx := t.Context()
			manager.operationMu.Lock()
			manager.checkNetworkLifecycle(ctx, &observed)
			manager.operationMu.Unlock()
			if got := manager.Status(); got.State != StateConnected || control.revokeCalls != 0 {
				t.Fatalf("busy operation changed current session: %+v", got)
			}
			observed.observe("old-session", tc.fingerprint, 2*time.Second, nil)
			control.revokeErr = errors.New("offline")
			manager.checkNetworkLifecycle(ctx, &observed)
			if got := manager.Status(); got.State != StateDegraded || got.Diagnostic != "disconnect_incomplete" || got.RecoverySessionID != "" {
				t.Fatalf("failed cleanup published recovery: %+v", got)
			}
			control.revokeErr = nil
			manager.checkNetworkLifecycle(ctx, &observed)
			manager.checkNetworkLifecycle(ctx, &observed)
			got := manager.Status()
			if got.State != StateDisconnected || got.SessionID != "" || got.RecoverySessionID != "old-session" || got.RecoveryPreviousGatewayID != "gateway-1" || got.Diagnostic != tc.reason || control.revokeCalls != 2 || control.lastRevoke.ReasonCode != tc.reason {
				t.Fatalf("cleanup did not retain exact failure: %+v, revokes=%d", got, control.revokeCalls)
			}
		})
	}
}

func TestVPNLifecycleWithholdsRecoveryWhenSessionCannotResume(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, reason string
		adjust       func(*Manager, *time.Time)
	}{
		{"user disconnect", "user_disconnected", func(*Manager, *time.Time) {}},
		{"permission revoked", "authorization_revoked", func(*Manager, *time.Time) {}},
		{"expired session", "vpn_health_changed", func(m *Manager, now *time.Time) { *now = m.sessionUntil }},
		{"policy disables failover", "vpn_health_changed", func(m *Manager, _ *time.Time) { m.status.FailoverOnDisconnect = false }},
		{"credentials released", "vpn_health_changed", func(m *Manager, _ *time.Time) { m.options.ManagedCredentialsReleased = func() bool { return true } }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			manager, _, now := vpnLifecycleFixture(t)
			tc.adjust(manager, now)
			if got, err := manager.disconnectLocked(t.Context(), tc.reason); err != nil || got.RecoverySessionID != "" || got.RecoveryValidUntil != nil {
				t.Fatalf("unsafe recovery: %+v, err=%v", got, err)
			}
		})
	}
}

func TestVPNLifecycleWaitsForSameLoginAfterWake(t *testing.T) {
	t.Parallel()
	manager, _, now := vpnLifecycleFixture(t)
	scope := NativeUIScope{ServerURL: "https://org.example.test", UserID: "user-1", SessionID: "ui-session-1", Epoch: "native-ui-scope-1", Generation: 1, Authenticated: true}
	presence := &UIProcessPresence{}
	if err := presence.ConfigureAdmissionLease(Config{StrictAdmissionUILease: true, NativeUIServerURL: scope.ServerURL, NativeUIUserID: scope.UserID}); err != nil {
		t.Fatal(err)
	}
	if err := presence.strict.observe(scope, *now); err != nil {
		t.Fatal(err)
	}
	manager.options.RequireManagedLogin = true
	manager.options.UIPresence = presence
	manager.options.ManagedCredentialExpiry = func() time.Time { return now.Add(time.Minute) }
	manager.vpnLoginScope = scope
	*now = now.Add(35 * time.Second)

	if err := manager.Cycle(t.Context()); err != nil {
		t.Fatal(err)
	}
	if got := manager.Status(); got.State != StateDisconnected || got.Diagnostic != "vpn_recovery_waiting_for_presence" || got.RecoverySessionID != "" {
		t.Fatalf("expected wait for same login after idle: %+v", got)
	}
	if err := presence.strict.observe(scope, *now); err != nil {
		t.Fatal(err)
	}
	if got := manager.Status(); got.RecoverySessionID != "old-session" || got.Diagnostic != "ui_presence_lost" {
		t.Fatalf("same login heartbeat did not release recovery: %+v", got)
	}
	scope.Generation++
	scope.Authenticated = false
	scope.SessionID = ""
	if err := presence.strict.observe(scope, *now); err != nil {
		t.Fatal(err)
	}
	if got := manager.Status(); got.RecoverySessionID != "" || got.Diagnostic != "" {
		t.Fatalf("logout left a recovery candidate visible: %+v", got)
	}
}

func TestVPNLifecycleIgnoresOldSessionEvent(t *testing.T) {
	t.Parallel()
	manager, control, _ := vpnLifecycleFixture(t)
	observed := vpnLifecycleObservation{sessionID: "other-session", reason: "system_resume_requires_reconnect"}
	manager.checkNetworkLifecycle(t.Context(), &observed)
	if control.revokeCalls != 0 || manager.Status().SessionID != "old-session" {
		t.Fatal("stale event disconnected a different session")
	}
}

func TestVPNRecoveryRevalidatesSessionAndPreparedProfile(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, session, preparedProfile string
		prepareErr                     error
		prepares                       int
		available                      bool
	}{
		{"stale session", "stale-session", "vpn-profile", nil, 0, true},
		{"wrong profile", "old-session", "someone-else", nil, 1, false},
		{"retryable preparation", "old-session", "", &RuntimeHTTPError{StatusCode: http.StatusServiceUnavailable}, 1, true},
		{"authorization denied", "old-session", "", &RuntimeHTTPError{StatusCode: http.StatusForbidden}, 1, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			manager, control, _ := vpnLifecycleFixture(t)
			runtime := &vpnRecoveryFixtureControl{fakeControl: control, profileID: tc.preparedProfile, prepareErr: tc.prepareErr}
			manager.control = runtime
			if _, err := manager.disconnectLocked(t.Context(), "vpn_health_changed"); err != nil {
				t.Fatal(err)
			}
			_, err := manager.Connect(t.Context(), ConnectInput{RecoverySessionID: tc.session, IntentID: "intent-1", IntentToken: testAccessGrantToken})
			got := manager.Status()
			if err == nil || runtime.prepares != tc.prepares || (got.RecoverySessionID != "") != tc.available {
				t.Fatalf("result=%+v prepare calls=%d err=%v", got, runtime.prepares, err)
			}
		})
	}
}

func TestVPNAmbiguousCommitCannotRetryWithNewIntent(t *testing.T) {
	t.Parallel()
	manager, control, _ := vpnLifecycleFixture(t)
	runtime := &vpnRecoveryFixtureControl{fakeControl: control, profileID: "vpn-profile"}
	manager.control = runtime
	if _, err := manager.disconnectLocked(t.Context(), "vpn_health_changed"); err != nil {
		t.Fatal(err)
	}
	_, err := manager.Connect(t.Context(), ConnectInput{RecoverySessionID: "old-session", IntentID: "intent-1", IntentToken: testAccessGrantToken})
	if err == nil || runtime.commits != 1 || manager.Status().RecoverySessionID != "" {
		t.Fatalf("uncertain commit allowed duplicate recovery: status=%+v, commits=%d, err=%v", manager.Status(), runtime.commits, err)
	}
}

func TestVPNLifecycleGivesPathControllerTimeToRecover(t *testing.T) {
	t.Parallel()
	manager, control, now := vpnLifecycleFixture(t)
	paths := &vpnPathFixture{fakeConfigurationExecutor: manager.executor.(*fakeConfigurationExecutor)}
	manager.executor = paths
	observed := vpnLifecycleObservation{sessionID: "old-session"}
	paths.observations = []WireGuardPathObservation{
		{Mode: "disconnected", ObservedAt: now.Add(-time.Minute)},
		{Mode: "relay_udp", ObservedAt: *now},
	}
	manager.checkNetworkLifecycle(t.Context(), &observed)
	paths.observations[1].Mode = "disconnected"
	manager.checkNetworkLifecycle(t.Context(), &observed)
	if control.revokeCalls != 0 {
		t.Fatal("recent or partial path loss restarted the VPN session")
	}
	*now = now.Add(vpnDisconnectedGrace)
	manager.checkNetworkLifecycle(t.Context(), &observed)
	if got := manager.Status(); got.RecoverySessionID != "old-session" || got.Diagnostic != "vpn_health_changed" {
		t.Fatalf("all paths stayed disconnected without restarting the VPN: %+v", got)
	}
}

func TestVPNLifecycleDoesNotRecoverInvalidLease(t *testing.T) {
	t.Parallel()
	manager, _, now := vpnLifecycleFixture(t)
	manager.nextRenewAt = *now
	manager.status.ConfigurationVersion = 1
	if err := manager.Cycle(t.Context()); err == nil {
		t.Fatal("invalid renewed lease was accepted")
	}
	if got := manager.Status(); got.RecoverySessionID != "" || got.SessionID != "" || got.Diagnostic != "lease_revoked" {
		t.Fatalf("revocation was lost or reconnect was permitted: %+v", got)
	}
}

type vpnPathFixture struct {
	*fakeConfigurationExecutor
	observations []WireGuardPathObservation
}

func (f *vpnPathFixture) PathReadback() *WireGuardPathReadback {
	return &WireGuardPathReadback{Observations: f.observations}
}

func vpnLifecycleFixture(t *testing.T) (*Manager, *fakeControl, *time.Time) {
	t.Helper()
	now := time.Now().UTC()
	control := &fakeControl{}
	executor := &fakeConfigurationExecutor{}
	manager, err := NewManager(ManagerOptions{RuntimeID: "endpoint-1", DeviceID: "device-1", PollInterval: time.Second, HeartbeatInterval: time.Minute, RenewBefore: 10 * time.Second, MaxClockSkew: time.Minute}, control, executor, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	manager.now = func() time.Time { return now }
	connectedAt := now
	manager.sessionUntil = now.Add(2 * time.Minute)
	manager.status.State, manager.status.SessionID, manager.status.ProfileID = StateConnected, "old-session", "vpn-profile"
	manager.status.GatewayID = "gateway-1"
	manager.status.ConnectedAt, manager.status.ValidUntil, manager.status.FailoverOnDisconnect = &connectedAt, manager.sessionUntil, true
	manager.leaseIDs = []string{"lease-1"}
	manager.disabled = false
	return manager, control, &now
}

type vpnRecoveryFixtureControl struct {
	*fakeControl
	profileID  string
	prepareErr error
	prepares   int
	commits    int
}

func (control *vpnRecoveryFixtureControl) PrepareManagedVPN(context.Context, VPNManagedConnectRequest) (VPNManagedPrepareResult, error) {
	control.prepares++
	return VPNManagedPrepareResult{ProfileID: control.profileID}, control.prepareErr
}

func (*vpnRecoveryFixtureControl) ProbeVPN(context.Context, VPNManagedPrepareResult) (VPNProbeBatch, error) {
	return VPNProbeBatch{}, nil
}

func (control *vpnRecoveryFixtureControl) ConnectManagedVPN(context.Context, VPNManagedConnectRequest) (VPNManagedConnectResult, error) {
	control.commits++
	return VPNManagedConnectResult{}, context.DeadlineExceeded
}

func TestPhysicalUplinkFingerprint(t *testing.T) {
	a := nativeRoute{Destination: netip.MustParsePrefix("0.0.0.0/0"), Gateway: netip.MustParseAddr("192.168.1.1"), Interface: nativeInterface{Index: 1, Kind: "physical", Addresses: []netip.Prefix{netip.MustParsePrefix("192.168.1.2/24")}}, Metric: 10}
	b := a
	b.Interface.Index = 2
	b.Metric = 20
	fingerprint := physicalUplinkFingerprint([]nativeRoute{a, b})
	tunnel := a
	tunnel.Interface.Kind = "tunnel"
	tunnel.Interface.Index = 99
	tunnel.Interface.Name = "utun99"
	tunnel.Metric = 1
	if physicalUplinkFingerprint([]nativeRoute{tunnel, b, a}) != fingerprint {
		t.Fatal("tunnel changed physical exit")
	}
	b.Metric = 5
	if physicalUplinkFingerprint([]nativeRoute{a, b}) == fingerprint {
		t.Fatal("missed change of default exit")
	}
	a.Gateway = netip.MustParseAddr("192.168.1.254")
	if physicalUplinkFingerprint([]nativeRoute{a}) == fingerprint {
		t.Fatal("missed change of next hop")
	}
}
