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
	testDarwinEnrollmentLegacy    = "/Applications/Soha.app" + appidentity.MacUI
	testDarwinEnrollmentCurrent   = appidentity.MacInstalledBundle + appidentity.MacUI
)

func darwinEnrollmentFixture(t *testing.T) (unixOnboardingStore, endpointOnboardingState, *darwinOnboardingStore) {
	t.Helper()
	directory := t.TempDir()
	record := unixOnboardingStore{path: filepath.Join(directory, unixOnboardingFilename)}
	state := endpointOnboardingState{
		Binding: OnboardingBinding{ServerOrigin: "https://example.test", UserID: "owner", SessionID: "sign-in", DeviceID: "desktop"},
		UnixUID: 501, Executable: testDarwinEnrollmentCurrent, RequestID: "request", RuntimeID: "runtime",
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
	}
	return record, state, store
}

func TestDarwinEnrollmentRestartPreservesIdentity(t *testing.T) {
	record, original, store := darwinEnrollmentFixture(t)
	peer := onboardingPeer{uid: original.UnixUID, executable: testDarwinEnrollmentCurrent}
	service, err := newOnboardingService(store, filepath.Dir(record.path), store.publisher, "test",
		func(net.Conn) (onboardingPeer, error) { return peer, nil })
	if err != nil {
		t.Fatal(err)
	}
	if service.state.Executable != testDarwinEnrollmentCurrent {
		t.Fatalf("unexpected executable %q", service.state.Executable)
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
	afterRestart.pin = darwinEnrollmentPublisher{}
	got, err := afterRestart.Load()
	if err != nil || !reflect.DeepEqual(got, updated) {
		t.Fatalf("restart lost the enrollment: %v", err)
	}

	afterRestart.publisher = "team:1234567890/com.opensoha.app"
	for _, executable := range []string{testDarwinEnrollmentCurrent, testDarwinEnrollmentLegacy} {
		afterRestart.executable = executable
		if _, err := afterRestart.Load(); err == nil {
			t.Fatalf("a different team was accepted at %q", executable)
		}
	}
}

func TestDarwinEnrollmentRequiresCurrentPathAndOwner(t *testing.T) {
	record, original, store := darwinEnrollmentFixture(t)
	for _, path := range []string{testDarwinEnrollmentLegacy, "/tmp/Soha Connect.app" + appidentity.MacUI, "/Applications/./Soha Connect.app" + appidentity.MacUI, testDarwinEnrollmentCurrent} {
		invalid := original
		invalid.Executable = path
		if path == testDarwinEnrollmentCurrent {
			invalid.UnixUID++
		}
		if err := record.Save(invalid); err != nil {
			t.Fatal(err)
		}
		if _, err := store.Load(); err == nil {
			t.Fatalf("accepted owner at %s", path)
		}
		if err := store.Save(invalid); err == nil {
			t.Fatalf("saved owner at %s", path)
		}
		got, err := record.Load()
		if err != nil || !reflect.DeepEqual(got, invalid) {
			t.Fatalf("denied operation changed identity: %v", err)
		}
	}
}

func TestDarwinPendingEnrollmentRestart(t *testing.T) {
	_, original, store := darwinEnrollmentFixture(t)
	attempt, err := newEndpointCredentialAttempt()
	if err != nil {
		t.Fatal(err)
	}
	pending := endpointOnboardingState{Binding: original.Binding, UnixUID: original.UnixUID, Executable: original.Executable, Attempt: attempt}
	if err := store.Save(pending); err != nil {
		t.Fatal(err)
	}
	restarted := *store
	restarted.pin = darwinEnrollmentPublisher{}
	got, err := restarted.Load()
	if err != nil || !reflect.DeepEqual(got, pending) {
		t.Fatalf("pending enrollment lost: %v", err)
	}
	restarted.publisher = "team:1234567890/com.opensoha.app"
	if _, err := restarted.Load(); err == nil {
		t.Fatal("wrong team accepted before enrollment completed")
	}
}

func TestDarwinEnrollmentPublisherWriteFailureAndReset(t *testing.T) {
	record, original, store := darwinEnrollmentFixture(t)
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
		t.Fatalf("publisher failure altered the enrollment: %v", err)
	}
	store.publisherPath = publisherPath
	if err := store.pinPublisher(state); err != nil {
		t.Fatal(err)
	}
	if err := store.Save(endpointOnboardingState{}); err != nil {
		t.Fatal(err)
	}
	afterReset := *store
	if empty, err := afterReset.Load(); err != nil || empty.hasOwner() {
		t.Fatalf("reset did not clear the owner: %v", err)
	}
	replacement := original
	replacement.RequestID, replacement.RuntimeID = "next-request", "next-runtime"
	if err := record.Save(replacement); err != nil {
		t.Fatal(err)
	}
	if got, err := afterReset.Load(); err != nil || !reflect.DeepEqual(got, replacement) {
		t.Fatalf("new enrollment did not load: %v", err)
	}
}
