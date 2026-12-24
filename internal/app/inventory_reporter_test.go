package app

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/opensoha/soha-connect/internal/inventory"
)

func TestInventoryReporterLifecycle(t *testing.T) {
	now := time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
	current := inventory.DeviceFacts{
		OSName:       "macOS",
		Architecture: "arm64",
		Model:        "Mac14,9",
		SerialNumber: "C02TEST123",
		AgentVersion: "1.0.0",
		HardwareProfile: &inventory.HardwareProfile{
			MemoryBytes: 16 << 30,
		},
	}

	var reports []inventoryReport
	var reportErr error
	reporter := newInventoryReporter(inventoryReporterOptions{
		Collect: func(ts time.Time) (string, inventory.DeviceFacts) {
			f := current
			f.CollectedAt = ts
			f.FactsFingerprint = inventory.ComputeFactsFingerprint(f)
			return "laptop", f
		},
		Report: func(_ context.Context, r inventoryReport) error {
			if reportErr != nil {
				return reportErr
			}
			reports = append(reports, r)
			return nil
		},
		ReportInterval: 24 * time.Hour,
		CheckInterval:  15 * time.Minute,
		Now:            func() time.Time { return now },
	})

	// 1. Startup triggers report.
	reported, r, err := reporter.runOnce(context.Background())
	if err != nil || !reported || r.Reason != inventoryReportReasonStartup {
		t.Fatalf("startup: reported=%v reason=%q err=%v", reported, r.Reason, err)
	}

	// 2. Unchanged facts within 24h skip report.
	now = now.Add(1 * time.Hour)
	reported, _, err = reporter.runOnce(context.Background())
	if err != nil || reported {
		t.Fatalf("unchanged: reported=%v err=%v", reported, err)
	}

	// 3. Hardware fingerprint change triggers immediate report.
	current.HardwareProfile = &inventory.HardwareProfile{MemoryBytes: 32 << 30}
	now = now.Add(15 * time.Minute)
	reported, r, err = reporter.runOnce(context.Background())
	if err != nil || !reported || r.Reason != inventoryReportReasonFingerprintChanged {
		t.Fatalf("fingerprint change: reported=%v reason=%q err=%v", reported, r.Reason, err)
	}

	// 4. Failed interval report does not suppress retry.
	now = now.Add(24 * time.Hour)
	reportErr = errors.New("network down")
	reported, r, err = reporter.runOnce(context.Background())
	if err == nil || reported || r.Reason != inventoryReportReasonInterval {
		t.Fatalf("failed interval: reported=%v reason=%q err=%v", reported, r.Reason, err)
	}

	// 5. Retry succeeds after 24h interval.
	reportErr = nil
	now = now.Add(15 * time.Minute)
	reported, r, err = reporter.runOnce(context.Background())
	if err != nil || !reported || r.Reason != inventoryReportReasonInterval {
		t.Fatalf("retry interval: reported=%v reason=%q err=%v", reported, r.Reason, err)
	}

	if len(reports) != 3 {
		t.Fatalf("got %d reports, want 3", len(reports))
	}
}

func TestInventoryReporterSeedSkipsDuplicateStartup(t *testing.T) {
	now := time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
	base := inventory.DeviceFacts{
		OSName:       "linux",
		Architecture: "amd64",
		SerialNumber: "SN-1",
		AgentVersion: "1.0.0",
	}
	base.FactsFingerprint = inventory.ComputeFactsFingerprint(base)

	var count int
	reporter := newInventoryReporter(inventoryReporterOptions{
		Collect: func(ts time.Time) (string, inventory.DeviceFacts) {
			f := base
			f.CollectedAt = ts
			return "desktop", f
		},
		Report: func(_ context.Context, _ inventoryReport) error {
			count++
			return nil
		},
		ReportInterval: 24 * time.Hour,
		Now:            func() time.Time { return now },
	})
	reporter.seed(base, now)

	// Immediate check skips duplicate startup report.
	reported, _, err := reporter.runOnce(context.Background())
	if err != nil || reported || count != 0 {
		t.Fatalf("seeded unchanged: reported=%v count=%d err=%v", reported, count, err)
	}

	// 24h later triggers interval report.
	now = now.Add(24 * time.Hour)
	reported, r, err := reporter.runOnce(context.Background())
	if err != nil || !reported || r.Reason != inventoryReportReasonInterval || count != 1 {
		t.Fatalf("seeded 24h: reported=%v reason=%q count=%d err=%v", reported, r.Reason, count, err)
	}
}

func TestInventoryReporterRunExitsOnCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	reporter := newInventoryReporter(inventoryReporterOptions{
		Collect: func(ts time.Time) (string, inventory.DeviceFacts) {
			return "laptop", inventory.DeviceFacts{OSName: "darwin", CollectedAt: ts}
		},
		Report: func(_ context.Context, _ inventoryReport) error {
			cancel()
			return nil
		},
		ReportInterval: 24 * time.Hour,
		CheckInterval:  50 * time.Millisecond,
	})
	go func() {
		reporter.run(ctx)
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("reporter.run did not exit on context cancellation")
	}
}

func TestInventoryReporterRunSkipsInitialProbeWhenSeeded(t *testing.T) {
	now := time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
	base := inventory.DeviceFacts{OSName: "darwin", Architecture: "arm64", SerialNumber: "SN-2", AgentVersion: "1.0.0"}
	base.FactsFingerprint = inventory.ComputeFactsFingerprint(base)
	var collects int
	reporter := newInventoryReporter(inventoryReporterOptions{
		Collect: func(ts time.Time) (string, inventory.DeviceFacts) {
			collects++
			return "laptop", base
		},
		Report:         func(_ context.Context, _ inventoryReport) error { return nil },
		ReportInterval: 24 * time.Hour,
		CheckInterval:  time.Hour,
		Now:            func() time.Time { return now },
	})
	reporter.seed(base, now)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		reporter.run(ctx)
		close(done)
	}()
	time.Sleep(25 * time.Millisecond)
	cancel()
	<-done
	if collects != 0 {
		t.Fatalf("expected seeded run to skip immediate probe, got collects=%d", collects)
	}
}
