package desktop

import (
	"bytes"
	"image"
	"image/draw"
	"image/png"
	"runtime"
	"strings"
	"sync"

	"github.com/opensoha/soha-connect/internal/appidentity"
	"github.com/wailsapp/wails/v3/pkg/application"
)

type TrayState struct {
	Locale           string `json:"locale"`
	ConnectionStatus string `json:"connectionStatus"`
	ServerLabel      string `json:"serverLabel"`
}

func normalizeTrayState(in TrayState) TrayState {
	if in.Locale != "en_US" {
		in.Locale = "zh_CN"
	}
	switch in.ConnectionStatus {
	case "online", "checking", "offline", "unconfigured", "not_ready", "tls_error", "incompatible":
	default:
		in.ConnectionStatus = "checking"
	}
	label := strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < 0x20 {
			return -1
		}
		return r
	}, in.ServerLabel))
	runes := []rune(label)
	in.ServerLabel = strings.TrimSpace(string(runes[:min(len(runes), 64)]))
	return in
}

type trayLabels struct {
	Status   string
	ShowMain string
	Quit     string
}

func formatTrayLabels(state TrayState) trayLabels {
	var zh, en string
	switch state.ConnectionStatus {
	case "online":
		zh, en = "已连接", "Connected"
		if state.ServerLabel != "" {
			zh += " · " + state.ServerLabel
			en += " · " + state.ServerLabel
		}
	case "offline":
		zh, en = "连接断开", "Offline"
	case "unconfigured":
		zh, en = "未配置服务器", "Server not configured"
	case "not_ready":
		zh, en = "服务未就绪", "Service not ready"
	case "tls_error":
		zh, en = "证书校验失败", "TLS error"
	case "incompatible":
		zh, en = "服务端版本不兼容", "Incompatible server"
	default:
		zh, en = "正在连接...", "Connecting..."
	}
	if state.Locale == "en_US" {
		return trayLabels{en, "Show " + appidentity.DisplayName, "Quit"}
	}
	return trayLabels{zh, "打开 " + appidentity.DisplayName, "退出"}
}

type Tray struct {
	mu        sync.Mutex
	labels    trayLabels
	applied   trayLabels
	scheduled bool

	dispatch func(func())
	refresh  func(previous, next trayLabels)
}

func (c *Tray) Update(in TrayState) {
	labels := formatTrayLabels(normalizeTrayState(in))
	c.mu.Lock()
	if labels == c.labels {
		c.mu.Unlock()
		return
	}
	c.labels = labels
	if c.scheduled {
		c.mu.Unlock()
		return
	}
	c.scheduled = true
	c.mu.Unlock()

	c.dispatch(func() {
		for {
			c.mu.Lock()
			previous, next := c.applied, c.labels
			if previous == next {
				c.scheduled = false
				c.mu.Unlock()
				return
			}
			c.applied = next
			c.mu.Unlock()
			c.refresh(previous, next)
		}
	})
}

func ConfigureTray(app *application.App, mainWindow *application.WebviewWindow, icon []byte) *Tray {
	initial := formatTrayLabels(normalizeTrayState(TrayState{}))
	tray := app.SystemTray.New()
	tray.SetTooltip(appidentity.DisplayName)
	if runtime.GOOS == "darwin" {
		if padded, err := MacTrayIcon(icon); err == nil {
			icon = padded
		} else {
			app.Logger.Error("pad menu bar icon", "error", err)
		}
		tray.SetTemplateIcon(icon)
	} else {
		tray.SetIcon(icon)
	}
	menu := app.NewMenu()
	status := menu.Add(initial.Status).SetEnabled(false)
	showMain := menu.Add(initial.ShowMain).OnClick(func(_ *application.Context) {
		ActivateMainWindow(mainWindow)
	})
	menu.AddSeparator()
	quit := menu.Add(initial.Quit).OnClick(func(_ *application.Context) {
		app.Quit()
	})
	tray.SetMenu(menu)
	tray.OnClick(func() {
		ActivateMainWindow(mainWindow)
	})
	return &Tray{
		labels:   initial,
		applied:  initial,
		dispatch: application.InvokeAsync,
		refresh: func(previous, next trayLabels) {
			// SetLabel updates the attached native items. Menu.Update builds
			// a separate application menu on Windows and Linux.
			if previous.Status != next.Status {
				status.SetLabel(next.Status)
			}
			if previous.ShowMain != next.ShowMain {
				showMain.SetLabel(next.ShowMain)
				quit.SetLabel(next.Quit)
			}
		},
	}
}

func MacTrayIcon(data []byte) ([]byte, error) {
	icon, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	bounds := icon.Bounds()
	// Wails scales the canvas to the menu bar height; inset the artwork by 1/12 per side.
	padding := image.Pt(bounds.Dx()/10, bounds.Dy()/10)
	canvas := image.NewNRGBA(image.Rect(0, 0, bounds.Dx()+2*padding.X, bounds.Dy()+2*padding.Y))
	draw.Draw(canvas, bounds.Sub(bounds.Min).Add(padding), icon, bounds.Min, draw.Src)
	var result bytes.Buffer
	if err := png.Encode(&result, canvas); err != nil {
		return nil, err
	}
	return result.Bytes(), nil
}
