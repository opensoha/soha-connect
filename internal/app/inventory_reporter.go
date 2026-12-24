package app

import (
	"context"
	"sync"
	"time"

	"github.com/opensoha/soha-connect/internal/inventory"
	"github.com/opensoha/soha-connect/internal/logging"
)

const (
	defaultInventoryReportInterval = 24 * time.Hour
	defaultInventoryCheckInterval  = 15 * time.Minute
)

const (
	inventoryReportReasonStartup            = "startup"
	inventoryReportReasonFingerprintChanged = "fingerprint_changed"
	inventoryReportReasonInterval           = "interval"
)

type inventoryReport struct {
	DeviceType string
	Facts      inventory.DeviceFacts
	Reason     string
}

type inventoryReporterOptions struct {
	Collect        func(time.Time) (string, inventory.DeviceFacts)
	Report         func(context.Context, inventoryReport) error
	ReportInterval time.Duration
	CheckInterval  time.Duration
	Now            func() time.Time
}

type inventoryReporter struct {
	collect        func(time.Time) (string, inventory.DeviceFacts)
	report         func(context.Context, inventoryReport) error
	reportInterval time.Duration
	checkInterval  time.Duration
	now            func() time.Time

	mu              sync.Mutex
	hasReported     bool
	lastFingerprint string
	lastReportedAt  time.Time
}

func newInventoryReporter(opts inventoryReporterOptions) *inventoryReporter {
	reportInterval := opts.ReportInterval
	if reportInterval <= 0 {
		reportInterval = defaultInventoryReportInterval
	}
	checkInterval := opts.CheckInterval
	if checkInterval <= 0 {
		checkInterval = defaultInventoryCheckInterval
		if reportInterval < checkInterval {
			checkInterval = reportInterval
		}
	}
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	return &inventoryReporter{
		collect:        opts.Collect,
		report:         opts.Report,
		reportInterval: reportInterval,
		checkInterval:  checkInterval,
		now:            nowFn,
	}
}

// seed marks an already-collected startup snapshot as reported so the loop
// skips an immediate duplicate probe while preserving fingerprint/interval checks.
func (r *inventoryReporter) seed(facts inventory.DeviceFacts, reportedAt time.Time) {
	fp := facts.FactsFingerprint
	if fp == "" {
		fp = inventory.ComputeFactsFingerprint(facts)
	}
	r.mu.Lock()
	r.hasReported = true
	r.lastFingerprint = fp
	r.lastReportedAt = reportedAt.UTC()
	r.mu.Unlock()
}

func (r *inventoryReporter) runOnce(ctx context.Context) (bool, inventoryReport, error) {
	if r.collect == nil || r.report == nil {
		return false, inventoryReport{}, nil
	}
	now := r.now().UTC()
	deviceType, facts := r.collect(now)
	if facts.FactsFingerprint == "" {
		facts.FactsFingerprint = inventory.ComputeFactsFingerprint(facts)
	}

	r.mu.Lock()
	reason := r.reportReasonLocked(facts.FactsFingerprint, now)
	r.mu.Unlock()
	if reason == "" {
		return false, inventoryReport{}, nil
	}

	report := inventoryReport{
		DeviceType: deviceType,
		Facts:      facts,
		Reason:     reason,
	}
	if err := r.report(ctx, report); err != nil {
		return false, report, err
	}

	r.mu.Lock()
	r.hasReported = true
	r.lastFingerprint = facts.FactsFingerprint
	r.lastReportedAt = now
	r.mu.Unlock()
	return true, report, nil
}

func (r *inventoryReporter) reportReasonLocked(fingerprint string, now time.Time) string {
	if !r.hasReported {
		return inventoryReportReasonStartup
	}
	if fingerprint != r.lastFingerprint {
		return inventoryReportReasonFingerprintChanged
	}
	if now.Sub(r.lastReportedAt) >= r.reportInterval {
		return inventoryReportReasonInterval
	}
	return ""
}

func (r *inventoryReporter) run(ctx context.Context) {
	r.mu.Lock()
	seeded := r.hasReported
	r.mu.Unlock()
	if !seeded {
		r.runOnceLogged(ctx)
	}
	ticker := time.NewTicker(r.checkInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			r.runOnceLogged(ctx)
		}
	}
}

func (r *inventoryReporter) runOnceLogged(ctx context.Context) {
	reported, report, err := r.runOnce(ctx)
	if err != nil {
		logging.Log.Warn("inventory refresh failed", "component", "inventory", "event", "app.inventory.refresh_failed", "reason", report.Reason, "error", err, "error_type", logging.ErrorType(err))
		return
	}
	if reported {
		logging.Log.Info("inventory facts refreshed", "component", "inventory", "event", "app.inventory.refreshed", "reason", report.Reason)
	}
}
