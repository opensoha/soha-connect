//go:build darwin && cgo

package endpointservice

import (
	"errors"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/opensoha/soha-connect/internal/appidentity"
)

const (
	testDarwinEnrollmentPublisher = "team:ABCDEFGHIJ/com.opensoha.app"
	testDarwinEnrollmentLegacy    = appidentity.MacLegacyInstalledBundle + appidentity.MacUI
	testDarwinEnrollmentCurrent   = appidentity.MacInstalledBundle + appidentity.MacUI
)

func darwinEnrollmentFixture(t *testing.T) (unixOnboardingStore, endpointOnboardingState, *darwinOnboardingStore) {
	t.Helper()
	directory := t.TempDir()
	record := unixOnboardingStore{path: filepath.Join(directory, unixOnboardingFilename)}
	state := endpointOnboardingState{
		Binding: OnboardingBinding{ServerOrigin: "https://example.test", UserID: "owner", SessionID: "sign-in", DeviceID: "desktop"},
		UnixUID: 501, Executable: testDarwinEnrollmentLegacy, RequestID: "request", RuntimeID: "runtime",
		RemoteStatus: "enrolled", Active: true, Submitted: true,
		Attempt: endpointCredentialAttempt{Keys: OnboardingKeys{ControlKeyPEM: []byte("test-control"), IngestKeyPEM: []byte("test-ingest")},
			Bundle: &endpointCertificateBundle{RuntimeID: "runtime", Generation: 1}},
	}
	if err := record.Save(state); err != nil {
		t.Fatal(err)
	}
	store := &darwinOnboardingStore{
		onboardingStore: record, publisherPath: filepath.Join(directory, "desktop-publisher.json"),
		publisher: testDarwinEnrollmentPublisher, executable: testDarwinEnrollmentCurrent, uid: state.UnixUID,
		verifyLegacy: func() error { return errors.New("legacy package absent or signed by another team") },
	}
	return record, state, store
}

func TestDarwinEnrollmentPathMigrationPreservesIdentityAndRollback(t *testing.T) {
	record, original, store := darwinEnrollmentFixture(t)
	verified := 0
	store.verifyLegacy = func() error { verified++; return nil }
	peer := onboardingPeer{uid: original.UnixUID, executable: testDarwinEnrollmentCurrent}
	service, err := newOnboardingService(store, filepath.Dir(record.path), store.publisher, "test",
		func(net.Conn) (onboardingPeer, error) { return peer, nil })
	if err != nil {
		t.Fatal(err)
	}
	if verified != 1 || service.state.Executable != testDarwinEnrollmentCurrent {
		t.Fatalf("expected verified path migration, got %d verifications and %q", verified, service.state.Executable)
	}
	receipt, err := service.handle(t.Context(), nil, OnboardingInspect, OnboardingInput{Binding: original.Binding})
	if err != nil || receipt.RuntimeID != original.RuntimeID {
		t.Fatalf("new executable cannot inspect its existing enrollment: %v", err)
	}
	peer.executable = testDarwinEnrollmentLegacy
	if _, err := service.handle(t.Context(), nil, OnboardingInspect, OnboardingInput{Binding: original.Binding}); err == nil {
		t.Fatal("service accepted the legacy path while running from the new path")
	}
	if cfg, err := service.config(service.state); err != nil || cfg.UIExecutable != testDarwinEnrollmentCurrent {
		t.Fatalf("runtime did not select the new App: %q, %v", cfg.UIExecutable, err)
	}
	if err := store.pinPublisher(service.state); err != nil {
		t.Fatal(err)
	}

	updated := service.state
	updated.ControlConfirmed = true
	if err := service.save(updated); err != nil {
		t.Fatal(err)
	}
	onDisk, err := record.Load()
	expected := original
	expected.ControlConfirmed = true
	if err != nil || !reflect.DeepEqual(onDisk, expected) {
		t.Fatalf("persisted enrollment changed beyond renewal state: %v", err)
	}

	afterRestart := *store
	afterRestart.anchor = ""
	afterRestart.pin = darwinEnrollmentPublisher{}
	afterRestart.verifyLegacy = func() error { return os.ErrNotExist }
	got, err := afterRestart.Load()
	if err != nil || !reflect.DeepEqual(got, updated) {
		t.Fatalf("restart without the original bundle lost the enrollment: %v", err)
	}

	afterRestart.publisher = "team:1234567890/com.opensoha.app"
	for _, executable := range []string{testDarwinEnrollmentCurrent, testDarwinEnrollmentLegacy} {
		afterRestart.executable = executable
		if _, err := afterRestart.Load(); err == nil {
			t.Fatalf("a different team was accepted at %q", executable)
		}
	}
}

func TestDarwinEnrollmentPathMigrationRejectsUnverifiedRestore(t *testing.T) {
	for _, tc := range []struct {
		name          string
		modify        func(*endpointOnboardingState, *darwinOnboardingStore)
		checkedLegacy bool
	}{
		{name: "missing or wrong-team legacy App", checkedLegacy: true},
		{name: "different UID", modify: func(state *endpointOnboardingState, _ *darwinOnboardingStore) { state.UnixUID++ }},
		{name: "other directory", modify: func(state *endpointOnboardingState, _ *darwinOnboardingStore) {
			state.Executable = "/tmp/Soha.app" + appidentity.MacUI
		}},
		{name: "path alias", modify: func(state *endpointOnboardingState, _ *darwinOnboardingStore) {
			state.Executable = "/Applications/./Soha.app" + appidentity.MacUI
		}},
		{name: "reverse migration for current anchor", modify: func(state *endpointOnboardingState, store *darwinOnboardingStore) {
			state.Executable, store.executable = testDarwinEnrollmentCurrent, testDarwinEnrollmentLegacy
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			record, state, store := darwinEnrollmentFixture(t)
			if tc.modify != nil {
				tc.modify(&state, store)
				if err := record.Save(state); err != nil {
					t.Fatal(err)
				}
			}
			verified := false
			store.verifyLegacy = func() error { verified = true; return os.ErrPermission }
			if _, err := store.Load(); err == nil || verified != tc.checkedLegacy {
				t.Fatalf("wrong migration decision or legacy verification: %v, %v", err, verified)
			}
			got, err := record.Load()
			if err != nil || !reflect.DeepEqual(got, state) {
				t.Fatalf("denied migration wrote the legacy record: %v", err)
			}
			if _, err := os.Lstat(store.publisherPath); !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("denied migration created a publisher record: %v", err)
			}
		})
	}
}

func TestDarwinEnrollmentPublisherWriteFailureAndReset(t *testing.T) {
	record, original, store := darwinEnrollmentFixture(t)
	store.verifyLegacy = func() error { return nil }
	state, err := store.Load()
	if err != nil {
		t.Fatal(err)
	}
	publisherPath := store.publisherPath
	store.publisherPath = filepath.Join(filepath.Dir(record.path), "missing-parent", "publisher.json")
	if err := store.pinPublisher(state); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("publisher save failure was not returned: %v", err)
	}
	onDisk, err := record.Load()
	if err != nil || !reflect.DeepEqual(onDisk, original) {
		t.Fatalf("failed migration altered the rollback record: %v", err)
	}
	store.publisherPath = publisherPath
	if err := store.pinPublisher(state); err != nil {
		t.Fatal(err)
	}
	if err := store.Save(endpointOnboardingState{}); err != nil {
		t.Fatal(err)
	}
	afterReset := *store
	afterReset.verifyLegacy = func() error { return os.ErrNotExist }
	if empty, err := afterReset.Load(); err != nil || empty.hasOwner() {
		t.Fatalf("reset did not clear the owner: %v", err)
	}
	replacement := original
	replacement.RequestID, replacement.RuntimeID = "next-request", "next-runtime"
	if err := record.Save(replacement); err != nil {
		t.Fatal(err)
	}
	if _, err := afterReset.Load(); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("old publisher authorized a different enrollment: %v", err)
	}
}
