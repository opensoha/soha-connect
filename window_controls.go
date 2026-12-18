package main

import (
	"net/http"
	"runtime"
	"strconv"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const windowControlsPrefix = hostPrefix + "/host/window"

type mainWindowControls struct {
	isMaximized    func() bool
	minimize       func()
	toggleMaximize func() bool
	close          func()
}

type mainWindowState struct {
	Maximized      bool   `json:"maximized"`
	CustomControls bool   `json:"customControls"`
	Platform       string `json:"platform"`
}

func customWindowControlsForPlatform(platform string) bool {
	return platform == "windows" || platform == "linux"
}

func newMainWindowControls(window *application.WebviewWindow) mainWindowControls {
	return mainWindowControls{
		isMaximized: window.IsMaximised,
		minimize:    func() { application.InvokeSync(func() { window.Minimise() }) },
		close:       func() { application.InvokeSync(func() { window.Hide() }) },
		toggleMaximize: func() bool {
			return application.InvokeSyncWithResult(func() bool {
				// GTK reports the result later through its window state event.
				if window.IsMaximised() {
					window.UnMaximise()
					return false
				}
				window.Maximise()
				return true
			})
		},
	}
}

func (h *appHost) handleWindowState(writer http.ResponseWriter, request *http.Request) {
	if request.Method != http.MethodGet {
		writeMethodNotAllowed(writer, http.MethodGet)
		return
	}
	if !isTrustedAppRequest(request) {
		writeError(writer, http.StatusForbidden, "untrusted_origin", "Request origin is not allowed")
		return
	}
	state := mainWindowState{
		CustomControls: customWindowControlsForPlatform(runtime.GOOS),
		Platform:       runtime.GOOS,
	}
	if isMaximized := h.windowControls.isMaximized; isMaximized != nil {
		state.Maximized = isMaximized()
	}
	writeData(writer, http.StatusOK, state)
}

func (h *appHost) handleWindowAction(writer http.ResponseWriter, request *http.Request) {
	if !validateHostMutation(writer, request) {
		return
	}
	if request.Body != nil {
		// Reject bodies that would be truncated by decodeRequestJSON's read limit.
		request.Body = http.MaxBytesReader(writer, request.Body, 4096)
	}
	var input *struct{}
	if request.Body == nil || decodeRequestJSON(request, &input) != nil || input == nil {
		writeError(writer, http.StatusBadRequest, "invalid_request", "Request body must be an empty JSON object")
		return
	}
	switch request.URL.Path {
	case windowControlsPrefix + "/minimize":
		if minimize := h.windowControls.minimize; minimize != nil {
			minimize()
			writeData(writer, http.StatusOK, map[string]string{"status": "minimized"})
			return
		}
	case windowControlsPrefix + "/toggle-maximize":
		if toggle := h.windowControls.toggleMaximize; toggle != nil {
			writeData(writer, http.StatusOK, map[string]any{"status": "ok", "maximized": toggle()})
			return
		}
	case windowControlsPrefix + "/close":
		if closeWindow := h.windowControls.close; closeWindow != nil {
			closeWindow()
			writeData(writer, http.StatusOK, map[string]string{"status": "closed"})
			return
		}
	}
	writeError(writer, http.StatusServiceUnavailable, "main_window_unavailable", "Main window is unavailable")
}

func windowStateEventScript(maximized bool) string {
	return `window.dispatchEvent(new CustomEvent('soha-window-state', {detail: {maximized: ` + strconv.FormatBool(maximized) + `}}))`
}
