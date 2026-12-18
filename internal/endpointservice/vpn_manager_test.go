package endpointservice

import (
	"context"
	"errors"
	"slices"
	"strconv"
	"testing"
)

func TestManagedVPNSelectsUsingOnlyStableUplinkMeasurements(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name          string
		uplinks       []string
		withTargets   bool
		reportError   error
		wantReports   []string
		wantBatchID   string
		wantMeasuring int
	}{
		{name: "same network", uplinks: []string{"first", "first", "first"}, withTargets: true, wantReports: []string{"batch-1"}, wantBatchID: "batch-1", wantMeasuring: 1},
		{name: "switch during measurement", uplinks: []string{"first", "second", "second", "second", "second"}, withTargets: true, wantReports: []string{"batch-2"}, wantBatchID: "batch-2", wantMeasuring: 2},
		{name: "switch during report", uplinks: []string{"first", "first", "second", "second", "second", "second"}, withTargets: true, wantReports: []string{"batch-1", "batch-2"}, wantBatchID: "batch-2", wantMeasuring: 2},
		{name: "no configured probe", wantMeasuring: 0},
		{name: "ingest unavailable", uplinks: []string{"first", "first", "first"}, withTargets: true, reportError: errors.New("unavailable"), wantReports: []string{"batch-1"}, wantMeasuring: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			manager, control, _ := vpnLifecycleFixture(t)
			if _, err := manager.Disconnect(t.Context()); err != nil {
				t.Fatal(err)
			}
			if len(tc.uplinks) > 0 {
				manager.vpnUplink = fakeVPNUplink(t, tc.uplinks)
			}
			reporter := &vpnProbeFixtureReporter{err: tc.reportError}
			runtime := &vpnSelectionFixtureControl{fakeControl: control, withTargets: tc.withTargets}
			manager.telemetry, manager.control = reporter, runtime
			_, err := manager.Connect(t.Context(), ConnectInput{IntentID: "intent-1", IntentToken: testAccessGrantToken})
			if !errors.Is(err, errSelectionTestReachedCore) || !slices.Equal(reporter.batchIDs, tc.wantReports) ||
				runtime.lastConnect.ProbeBatchID != tc.wantBatchID || runtime.probeCalls != tc.wantMeasuring {
				t.Fatalf("selection err=%v reported=%v attached=%q measured=%d", err, reporter.batchIDs, runtime.lastConnect.ProbeBatchID, runtime.probeCalls)
			}
			results := manager.Status().ProbeResults
			if tc.wantMeasuring > 0 && (len(results) != 1 || results[0].RTTSamplesMs[0] != float64(tc.wantMeasuring)) {
				t.Fatalf("rendered measurements do not belong to the final network: %+v", results)
			}
		})
	}
}

func TestManagedVPNAbortsAfterRepeatedUplinkChanges(t *testing.T) {
	t.Parallel()
	manager, control, _ := vpnLifecycleFixture(t)
	if _, err := manager.Disconnect(t.Context()); err != nil {
		t.Fatal(err)
	}
	manager.vpnUplink = fakeVPNUplink(t, []string{"A", "B", "B", "C"})
	reporter := &vpnProbeFixtureReporter{}
	runtime := &vpnSelectionFixtureControl{fakeControl: control, withTargets: true}
	manager.telemetry, manager.control = reporter, runtime
	_, err := manager.Connect(t.Context(), ConnectInput{IntentID: "intent-1", IntentToken: testAccessGrantToken})
	if got := manager.Status(); !errors.Is(err, errVPNSelectionNetworkChanged) || got.Diagnostic != "vpn_network_changed_during_selection" ||
		runtime.probeCalls != 2 || runtime.lastConnect.IntentID != "" || len(reporter.batchIDs) != 0 || len(got.ProbeResults) != 0 || got.ProbeMeasuredAt != nil {
		t.Fatalf("stale measurements reached selection: status=%+v reports=%v probes=%d err=%v", got, reporter.batchIDs, runtime.probeCalls, err)
	}
}

func fakeVPNUplink(t *testing.T, uplinks []string) func() (string, error) {
	t.Helper()
	return func() (string, error) {
		t.Helper()
		if len(uplinks) == 0 {
			t.Fatal("unexpected uplink observation")
		}
		id := uplinks[0]
		uplinks = uplinks[1:]
		return id, nil
	}
}

var errSelectionTestReachedCore = errors.New("fixture observed managed connect")

type vpnSelectionFixtureControl struct {
	*fakeControl
	withTargets bool
	probeCalls  int
	lastConnect VPNManagedConnectRequest
}

func (runtime *vpnSelectionFixtureControl) PrepareManagedVPN(context.Context, VPNManagedConnectRequest) (VPNManagedPrepareResult, error) {
	prepared := VPNManagedPrepareResult{ProfileID: "vpn-profile"}
	if runtime.withTargets {
		prepared.Descriptors = []VPNProbeDescriptor{{GatewayID: "gateway-1", URL: "https://gateway.example.test/vpn/probe"}}
	}
	return prepared, nil
}

func (runtime *vpnSelectionFixtureControl) ProbeVPN(context.Context, VPNManagedPrepareResult) (VPNProbeBatch, error) {
	runtime.probeCalls++
	return VPNProbeBatch{
		BatchID: "batch-" + strconv.Itoa(runtime.probeCalls),
		Results: []VPNProbeResult{{GatewayID: "gateway-1", SentCount: 1, RTTSamplesMs: []float64{float64(runtime.probeCalls)}}},
	}, nil
}

func (runtime *vpnSelectionFixtureControl) ConnectManagedVPN(_ context.Context, request VPNManagedConnectRequest) (VPNManagedConnectResult, error) {
	runtime.lastConnect = request
	return VPNManagedConnectResult{}, errSelectionTestReachedCore
}

type vpnProbeFixtureReporter struct {
	batchIDs []string
	err      error
}

func (r *vpnProbeFixtureReporter) Heartbeat(context.Context, Status) error {
	return nil
}

func (r *vpnProbeFixtureReporter) VPNProbe(_ context.Context, batch VPNProbeBatch) error {
	r.batchIDs = append(r.batchIDs, batch.BatchID)
	return r.err
}
