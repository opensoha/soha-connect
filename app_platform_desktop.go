//go:build !android && !ios

package main

import (
	"github.com/opensoha/soha-connect/internal/auth"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/zalando/go-keyring"
)

func loadPlatformAppInstance() (appInstance, error) {
	return loadAppInstance()
}

func platformSessionKeyring() keyring.Keyring {
	return auth.SystemKeyring{}
}

func platformOpenBrowser(app *application.App) func(string) error {
	return app.Browser.OpenURL
}
