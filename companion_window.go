package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/draw"
	"image/png"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

const (
	companionWindowWidth  = 360
	companionWindowHeight = 430
)

type windowPosition struct {
	X int `json:"x"`
	Y int `json:"y"`
}

type windowPositionStore struct {
	mu   sync.Mutex
	path string
}

func (s *windowPositionStore) load() (windowPosition, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := os.ReadFile(s.path)
	if err != nil {
		return windowPosition{}, false
	}
	var position windowPosition
	if json.Unmarshal(data, &position) != nil || position.X < -100_000 || position.X > 100_000 || position.Y < -100_000 || position.Y > 100_000 {
		return windowPosition{}, false
	}
	return position, true
}

func (s *windowPositionStore) save(position windowPosition) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	directory := filepath.Dir(s.path)
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return fmt.Errorf("create companion state directory: %w", err)
	}
	temporary, err := os.CreateTemp(directory, ".companion-window-*.tmp")
	if err != nil {
		return fmt.Errorf("create companion position file: %w", err)
	}
	temporaryPath := temporary.Name()
	defer func() { _ = os.Remove(temporaryPath) }()
	if err := temporary.Chmod(0o600); err != nil {
		_ = temporary.Close()
		return fmt.Errorf("protect companion position file: %w", err)
	}
	if err := json.NewEncoder(temporary).Encode(position); err != nil {
		_ = temporary.Close()
		return fmt.Errorf("encode companion position: %w", err)
	}
	if err := temporary.Sync(); err != nil {
		_ = temporary.Close()
		return fmt.Errorf("sync companion position: %w", err)
	}
	if err := temporary.Close(); err != nil {
		return fmt.Errorf("close companion position file: %w", err)
	}
	if err := os.Rename(temporaryPath, s.path); err != nil {
		return fmt.Errorf("commit companion position: %w", err)
	}
	return nil
}

func newCompanionWindow(app *application.App, positions *windowPositionStore) *application.WebviewWindow {
	options := application.WebviewWindowOptions{
		Name:             "soha-companion",
		Title:            "Soha Companion",
		Width:            companionWindowWidth,
		Height:           companionWindowHeight,
		MinWidth:         companionWindowWidth,
		MinHeight:        companionWindowHeight,
		MaxWidth:         companionWindowWidth,
		MaxHeight:        companionWindowHeight,
		DisableResize:    true,
		Frameless:        true,
		Hidden:           true,
		AlwaysOnTop:      true,
		BackgroundType:   application.BackgroundTypeTransparent,
		BackgroundColour: application.NewRGBA(0, 0, 0, 0),
		URL:              "/companion",
		Mac: application.MacWindow{
			Backdrop:      application.MacBackdropTransparent,
			DisableShadow: true,
			TitleBar:      application.MacTitleBarHidden,
			WindowLevel:   application.MacWindowLevelFloating,
			CollectionBehavior: application.MacWindowCollectionBehaviorCanJoinAllSpaces |
				application.MacWindowCollectionBehaviorFullScreenAuxiliary,
			TabbingMode: application.MacWindowTabbingModeDisallowed,
		},
		Windows: application.WindowsWindow{
			DisableFramelessWindowDecorations: true,
			HiddenOnTaskbar:                   true,
			NonClientRegionSupport:            true,
			WindowDidMoveDebounceMS:           120,
		},
		Linux: application.LinuxWindow{
			WindowIsTranslucent:     true,
			WindowDidMoveDebounceMS: 120,
		},
	}
	if position, ok := positions.load(); ok {
		options.InitialPosition = application.WindowXY
		options.X = position.X
		options.Y = position.Y
	} else {
		options.InitialPosition = application.WindowCentered
	}

	window := app.Window.NewWithOptions(options)
	window.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
		event.Cancel()
		application.InvokeAsync(func() { window.Hide() })
	})
	window.OnWindowEvent(events.Common.WindowDidMove, func(_ *application.WindowEvent) {
		x, y := window.Position()
		if err := positions.save(windowPosition{X: x, Y: y}); err != nil && !errors.Is(err, os.ErrClosed) {
			app.Logger.Error("persist companion window position", "error", err)
		}
	})
	return window
}

type trayStateInput struct {
	Locale           string `json:"locale"`
	ConnectionStatus string `json:"connectionStatus"`
	ServerLabel      string `json:"serverLabel"`
	PendingCount     int    `json:"pendingCount"`
}

func normalizeTrayState(in trayStateInput) trayStateInput {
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
	in.PendingCount = max(0, min(in.PendingCount, 999))
	return in
}

type trayLabels struct {
	Status        string
	Tooltip       string
	ShowMain      string
	ShowCompanion string
	HideCompanion string
	Quit          string
}

func formatTrayLabels(state trayStateInput) trayLabels {
	tooltip := "Soha"
	if state.PendingCount > 0 {
		tooltip = fmt.Sprintf("Soha (%d)", state.PendingCount)
	}
	var zh, en string
	switch state.ConnectionStatus {
	case "online":
		zh, en = "已连接", "Connected"
		if state.PendingCount > 0 {
			zh += fmt.Sprintf(" · %d 条待处理", state.PendingCount)
			en += fmt.Sprintf(" · %d pending", state.PendingCount)
		} else if state.ServerLabel != "" {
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
		return trayLabels{en, tooltip, "Show Soha", "Show Companion", "Hide Companion", "Quit"}
	}
	return trayLabels{zh, tooltip, "打开 Soha", "显示伴随窗", "隐藏伴随窗", "退出"}
}

type trayController struct {
	mu        sync.Mutex
	labels    trayLabels
	applied   trayLabels
	scheduled bool

	dispatch func(func())
	refresh  func(previous, next trayLabels)
}

func (c *trayController) Update(in trayStateInput) {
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

func configureSystemTray(app *application.App, mainWindow *application.WebviewWindow, icon []byte, showCompanion, hideCompanion func()) *trayController {
	initial := formatTrayLabels(normalizeTrayState(trayStateInput{}))
	tray := app.SystemTray.New()
	tray.SetTooltip(initial.Tooltip)
	if runtime.GOOS == "darwin" {
		if padded, err := macTrayIcon(icon); err == nil {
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
		activateMainWindow(mainWindow)
	})
	show := menu.Add(initial.ShowCompanion).OnClick(func(_ *application.Context) {
		showCompanion()
	})
	hide := menu.Add(initial.HideCompanion).OnClick(func(_ *application.Context) {
		hideCompanion()
	})
	menu.AddSeparator()
	quit := menu.Add(initial.Quit).OnClick(func(_ *application.Context) {
		app.Quit()
	})
	tray.SetMenu(menu)
	tray.OnClick(func() {
		activateMainWindow(mainWindow)
	})
	return &trayController{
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
				show.SetLabel(next.ShowCompanion)
				hide.SetLabel(next.HideCompanion)
				quit.SetLabel(next.Quit)
			}
			if previous.Tooltip != next.Tooltip {
				tray.SetTooltip(next.Tooltip)
			}
		},
	}
}

func macTrayIcon(data []byte) ([]byte, error) {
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
