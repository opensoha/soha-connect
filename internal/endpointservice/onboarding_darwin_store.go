//go:build darwin && cgo

package endpointservice

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
)

type darwinEnrollmentPublisher struct {
	Enrollment [32]byte `json:"enrollment"`
	Publisher  string   `json:"publisher"`
}

type darwinOnboardingStore struct {
	onboardingStore
	publisherPath, publisher, executable string
	uid                                  uint32
	pin                                  darwinEnrollmentPublisher
}

func (store *darwinOnboardingStore) Load() (endpointOnboardingState, error) {
	state, err := store.onboardingStore.Load()
	if err != nil || !state.hasOwner() {
		return state, err
	}
	if state.Executable != store.executable || state.WindowsSID != "" || state.RemovedSID != "" || state.UnixUID != store.uid ||
		state.RemovedUID != 0 && state.RemovedUID != store.uid {
		return endpointOnboardingState{}, errors.New("stored endpoint belongs to another desktop identity")
	}
	if err := readUnixRecord(store.publisherPath, 1024, &store.pin); err != nil && !errors.Is(err, os.ErrNotExist) {
		return endpointOnboardingState{}, fmt.Errorf("read protected macOS enrollment publisher: %w", err)
	}
	if store.pin.Enrollment == darwinEnrollmentDigest(state) && store.pin.Publisher != store.publisher {
		return endpointOnboardingState{}, errors.New("macOS signing team does not match the protected enrollment")
	}
	return state, nil
}

func (store *darwinOnboardingStore) Save(state endpointOnboardingState) error {
	if state.hasOwner() {
		if state.WindowsSID != "" || state.UnixUID != store.uid || state.Executable != store.executable {
			return errors.New("protected enrollment owner does not match the current macOS App")
		}
		if err := store.pinPublisher(state); err != nil {
			return err
		}
	}
	return store.onboardingStore.Save(state)
}

func (store *darwinOnboardingStore) pinPublisher(state endpointOnboardingState) error {
	if !state.hasOwner() {
		return nil
	}
	pin := darwinEnrollmentPublisher{Enrollment: darwinEnrollmentDigest(state), Publisher: store.publisher}
	if pin == store.pin {
		return nil
	}
	if err := writeUnixRecord(store.publisherPath, pin); err != nil {
		return fmt.Errorf("persist protected macOS enrollment publisher: %w", err)
	}
	store.pin = pin
	return nil
}

func darwinEnrollmentDigest(state endpointOnboardingState) [32]byte {
	// A pending enrollment has no server IDs yet. Its challenge separates retries from a fresh enrollment.
	request := state.RequestID
	if request == "" {
		request = state.Attempt.Proof.Challenge
	}
	raw, _ := json.Marshal(struct {
		Binding                  OnboardingBinding
		UID                      uint32
		Anchor, Request, Runtime string
	}{state.Binding, state.UnixUID, state.Executable, request, state.RuntimeID})
	return sha256.Sum256(raw)
}
