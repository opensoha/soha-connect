package desktop

import (
	"runtime"
	"strconv"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

func NewWindow(app *application.App, title string, mobile bool) *application.WebviewWindow {
	macTitleBar := application.MacTitleBarHiddenInset
	macTitleBar.ToolbarStyle = application.MacToolbarStyleUnifiedCompact
	window := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:                      title,
		Width:                      960,
		Height:                     640,
		MinWidth:                   800,
		MinHeight:                  560,
		Frameless:                  CustomWindowControls(runtime.GOOS),
		DefaultContextMenuDisabled: true,
		DevToolsEnabled:            false,
		Mac: application.MacWindow{
			InvisibleTitleBarHeight: 40,
			Backdrop:                application.MacBackdropTranslucent,
			TitleBar:                macTitleBar,
		},
		BackgroundColour: application.NewRGB(247, 248, 250),
		URL:              "/",
	})
	if !mobile {
		lastMaximized := false
		notifyWindowState := func(_ *application.WindowEvent) {
			application.InvokeAsync(func() {
				maximized := window.IsMaximised()
				if maximized != lastMaximized {
					lastMaximized = maximized
					window.ExecJS(windowStateEventScript(maximized))
				}
			})
		}
		window.OnWindowEvent(events.Common.WindowMaximise, notifyWindowState)
		window.OnWindowEvent(events.Common.WindowUnMaximise, notifyWindowState)
		window.OnWindowEvent(events.Common.WindowRestore, notifyWindowState)
		window.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
			window.Hide()
			event.Cancel()
		})
		if runtime.GOOS == "darwin" {
			app.Event.RegisterApplicationEventHook(events.Mac.ApplicationShouldHandleReopen, func(event *application.ApplicationEvent) {
				ActivateMainWindow(window)
				event.Cancel()
			})
		}
	}
	return window
}

func ActivateMainWindow(window interface {
	Restore()
	Show() application.Window
	Focus()
}) {
	window.Restore()
	window.Show()
	window.Focus()
}

type WindowControls struct {
	IsMaximized    func() bool
	Minimize       func()
	ToggleMaximize func() bool
	Close          func()
}

func CustomWindowControls(platform string) bool {
	return platform == "windows" || platform == "linux"
}

func NewWindowControls(window *application.WebviewWindow) WindowControls {
	return WindowControls{
		IsMaximized: window.IsMaximised,
		Minimize:    func() { application.InvokeSync(func() { window.Minimise() }) },
		Close:       func() { application.InvokeSync(func() { window.Hide() }) },
		ToggleMaximize: func() bool {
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

func windowStateEventScript(maximized bool) string {
	return `window.dispatchEvent(new CustomEvent('soha-window-state', {detail: {maximized: ` + strconv.FormatBool(maximized) + `}}))`
}
