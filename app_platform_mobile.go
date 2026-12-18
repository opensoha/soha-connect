//go:build android || ios

package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/zalando/go-keyring"
)

func loadPlatformAppInstance() (appInstance, error) {
	profile, networkMode := os.Getenv("SOHA_APP_PROFILE"), os.Getenv("SOHA_APP_NATIVE_NETWORK")
	if err := validateAppInstanceOptions(profile, networkMode); err != nil {
		return appInstance{}, err
	}
	root := mobileRuntime().StoragePath()
	if !filepath.IsAbs(root) {
		return appInstance{}, errors.New("mobile private storage is unavailable")
	}
	instance, err := resolveAppInstance(profile, "disabled", root, filepath.Join(root, "cache"))
	if err != nil {
		return appInstance{}, err
	}
	if err := validateAppInstancePlatform(instance); err != nil {
		return appInstance{}, err
	}
	return instance, nil
}

type mobileApplication interface {
	StoragePath() string
	OpenURL(string)
	SecureSet(string, string) error
	SecureGet(string) (string, bool, error)
	SecureDelete(string) error
}

func platformSessionKeyring() keyring.Keyring {
	return mobileSessionKeyring{runtime: mobileRuntime()}
}

func platformOpenBrowser(_ *application.App) func(string) error {
	return func(target string) error {
		mobileRuntime().OpenURL(target)
		return nil
	}
}

type mobileSessionKeyring struct {
	runtime mobileApplication
}

type mobileRefreshCredential struct {
	Account string `json:"account"`
	Token   string `json:"token"`
}

func (ring mobileSessionKeyring) Set(service, user, password string) error {
	if service == "" || user == "" || password == "" {
		return errors.New("mobile session credential is invalid")
	}
	value, err := json.Marshal(mobileRefreshCredential{Account: user, Token: password})
	if err != nil {
		return err
	}
	return ring.runtime.SecureSet(service, string(value))
}

func (ring mobileSessionKeyring) Get(service, user string) (string, error) {
	credential, err := ring.read(service)
	if err != nil {
		return "", err
	}
	if credential.Account != user {
		return "", keyring.ErrNotFound
	}
	return credential.Token, nil
}

func (ring mobileSessionKeyring) Delete(service, user string) error {
	credential, err := ring.read(service)
	if err != nil {
		return err
	}
	if credential.Account != user {
		return keyring.ErrNotFound
	}
	return ring.DeleteAll(service)
}

func (ring mobileSessionKeyring) DeleteAll(service string) error {
	return ring.runtime.SecureDelete(service)
}

func (ring mobileSessionKeyring) read(service string) (mobileRefreshCredential, error) {
	var credential mobileRefreshCredential
	value, found, err := ring.runtime.SecureGet(service)
	if err != nil {
		return credential, err
	}
	if !found {
		return credential, keyring.ErrNotFound
	}
	if err := json.Unmarshal([]byte(value), &credential); err != nil || credential.Account == "" || credential.Token == "" {
		return mobileRefreshCredential{}, errors.New("mobile session credential is invalid")
	}
	return credential, nil
}
