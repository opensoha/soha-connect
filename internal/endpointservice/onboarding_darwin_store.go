//go:build darwin && cgo

package endpointservice

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"

	"github.com/opensoha/soha-connect/internal/appidentity"
)

type darwinEnrollmentPublisher struct {
	Enrollment [32]byte `json:"enrollment"`
	Publisher  string   `json:"publisher"`
}

type darwinOnboardingStore struct {
	onboardingStore
	publisherPath, publisher, executable string
	uid                                  uint32
	verifyLegacy                         func() error
	anchor                               string
	pin                                  darwinEnrollmentPublisher
}

func (store *darwinOnboardingStore) Load() (endpointOnboardingState, error) {
	state, err := store.onboardingStore.Load()
	if err != nil || !state.hasOwner() {
		return state, err
	}
	if state.WindowsSID != "" || state.RemovedSID != "" || state.UnixUID != store.uid ||
		state.RemovedUID != 0 && state.RemovedUID != store.uid {
		return endpointOnboardingState{}, errors.New("stored endpoint belongs to another desktop identity")
	}
	if err := readUnixRecord(store.publisherPath, 1024, &store.pin); err != nil && !errors.Is(err, os.ErrNotExist) {
		return endpointOnboardingState{}, fmt.Errorf("read protected macOS enrollment publisher: %w", err)
	}
	digest := darwinEnrollmentDigest(state, state.Executable)
	pinned := digest != [32]byte{} && store.pin.Enrollment == digest
	if pinned && store.pin.Publisher != store.publisher {
		return endpointOnboardingState{}, errors.New("macOS signing team does not match the protected enrollment")
	}
	if state.Executable != store.executable {
		if state.Executable != appidentity.MacLegacyInstalledBundle+appidentity.MacUI ||
			store.executable != appidentity.MacInstalledBundle+appidentity.MacUI {
			return endpointOnboardingState{}, errors.New("stored endpoint belongs to another desktop identity")
		}
		if !pinned {
			if err := store.verifyLegacy(); err != nil {
				return endpointOnboardingState{}, fmt.Errorf("verify original macOS enrollment App: %w", err)
			}
		}
	}
	store.anchor = state.Executable
	state.Executable = store.executable
	return state, nil
}

func (store *darwinOnboardingStore) Save(state endpointOnboardingState) error {
	nextAnchor := ""
	if state.hasOwner() {
		if state.WindowsSID != "" || state.UnixUID != store.uid || state.Executable != store.executable {
			return errors.New("protected enrollment owner does not match the current macOS App")
		}
		nextAnchor = store.anchor
		if nextAnchor == "" {
			nextAnchor = state.Executable
		}
		if err := store.writePublisher(state, nextAnchor); err != nil {
			return err
		}
		// The older service needs this path on disk to read the enrollment after rollback.
		state.Executable = nextAnchor
	}
	if err := store.onboardingStore.Save(state); err != nil {
		return err
	}
	store.anchor = nextAnchor
	return nil
}

func (store *darwinOnboardingStore) pinPublisher(state endpointOnboardingState) error {
	return store.writePublisher(state, store.anchor)
}

func (store *darwinOnboardingStore) writePublisher(state endpointOnboardingState, anchor string) error {
	digest := darwinEnrollmentDigest(state, anchor)
	if digest == [32]byte{} {
		return nil
	}
	pin := darwinEnrollmentPublisher{Enrollment: digest, Publisher: store.publisher}
	if pin == store.pin {
		return nil
	}
	if err := writeUnixRecord(store.publisherPath, pin); err != nil {
		return fmt.Errorf("persist protected macOS enrollment publisher: %w", err)
	}
	store.pin = pin
	return nil
}

func darwinEnrollmentDigest(state endpointOnboardingState, anchor string) [32]byte {
	if state.UnixUID == 0 || !identifierPattern.MatchString(state.RequestID) ||
		!identifierPattern.MatchString(state.RuntimeID) || anchor == "" {
		return [32]byte{}
	}
	// Request and runtime IDs outlive credential renewal and change after enrollment is reset.
	raw, _ := json.Marshal(struct {
		Binding                  OnboardingBinding
		UID                      uint32
		Anchor, Request, Runtime string
	}{state.Binding, state.UnixUID, anchor, state.RequestID, state.RuntimeID})
	return sha256.Sum256(raw)
}
