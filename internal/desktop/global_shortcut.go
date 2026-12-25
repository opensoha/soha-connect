package desktop

import (
	"fmt"
	"slices"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const DefaultGlobalShortcut = "CmdOrCtrl+Alt+S"

type GlobalShortcutRegistrar interface {
	Register(accelerator string, callback func()) error
	Unregister(accelerator string) error
}

type ToggleableWindow interface {
	IsVisible() bool
	IsFocused() bool
	Hide() application.Window
	Restore()
	Show() application.Window
	Focus()
}

type GlobalShortcutState struct {
	Accelerator string `json:"accelerator"`
	Registered  bool   `json:"registered"`
	Supported   bool   `json:"supported"`
	Error       string `json:"error,omitempty"`
}

var canonicalModifierOrder = []string{"CmdOrCtrl", "Ctrl", "Alt", "Shift", "Super"}

var allowedNamedShortcutKeys = map[string]string{
	"space": "Space",
	"tab":   "Tab",
	"enter": "Enter",
	"up":    "Up",
	"down":  "Down",
	"left":  "Left",
	"right": "Right",
	"f1":    "F1",
	"f2":    "F2",
	"f3":    "F3",
	"f4":    "F4",
	"f5":    "F5",
	"f6":    "F6",
	"f7":    "F7",
	"f8":    "F8",
	"f9":    "F9",
	"f10":   "F10",
	"f11":   "F11",
	"f12":   "F12",
}

var allowedPunctuationShortcutKeys = map[string]struct{}{
	"-": {}, "=": {}, "[": {}, "]": {}, ";": {}, "'": {}, ",": {}, ".": {}, "/": {}, "`": {}, `\`: {},
}

func ToggleMainWindow(app interface{ Show() }, window ToggleableWindow) {
	if window == nil {
		return
	}
	if window.IsVisible() && window.IsFocused() {
		window.Hide()
		return
	}
	if app != nil {
		app.Show()
	}
	ActivateMainWindow(window)
}

func NormalizeGlobalAccelerator(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	parts := strings.Split(trimmed, "+")
	if len(parts) < 2 {
		return "", fmt.Errorf("shortcut %q must include at least one modifier and one key", raw)
	}
	seenMods := make(map[string]struct{}, 4)
	var mods []string
	var keyToken string

	for i, part := range parts {
		token := strings.TrimSpace(part)
		if token == "" {
			return "", fmt.Errorf("invalid shortcut %q: empty token", raw)
		}
		lower := strings.ToLower(token)
		if i < len(parts)-1 {
			var canonical string
			switch lower {
			case "cmdorctrl", "cmd", "command":
				canonical = "CmdOrCtrl"
			case "ctrl", "control":
				canonical = "Ctrl"
			case "alt", "option", "optionoralt":
				canonical = "Alt"
			case "shift":
				canonical = "Shift"
			case "super", "meta", "win":
				canonical = "Super"
			default:
				return "", fmt.Errorf("invalid modifier %q in shortcut %q", token, raw)
			}
			if _, dup := seenMods[canonical]; dup {
				return "", fmt.Errorf("duplicate modifier %q in shortcut %q", canonical, raw)
			}
			seenMods[canonical] = struct{}{}
			mods = append(mods, canonical)
			continue
		}
		if named, ok := allowedNamedShortcutKeys[lower]; ok {
			keyToken = named
			continue
		}
		if len(token) == 1 {
			ch := token[0]
			if (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') {
				keyToken = strings.ToUpper(token)
				continue
			}
			if ch >= '0' && ch <= '9' {
				keyToken = token
				continue
			}
			if _, ok := allowedPunctuationShortcutKeys[token]; ok {
				keyToken = token
				continue
			}
		}
		return "", fmt.Errorf("unsupported key %q in shortcut %q", token, raw)
	}
	if len(mods) == 0 || keyToken == "" {
		return "", fmt.Errorf("shortcut %q must include at least one modifier and one key", raw)
	}
	slices.SortFunc(mods, func(a, b string) int {
		return slices.Index(canonicalModifierOrder, a) - slices.Index(canonicalModifierOrder, b)
	})
	return strings.Join(append(mods, keyToken), "+"), nil
}

type GlobalShortcutController struct {
	mu         sync.Mutex
	registrar  GlobalShortcutRegistrar
	callback   func()
	current    string
	registered bool
	lastErr    string
}

func NewGlobalShortcutController(registrar GlobalShortcutRegistrar, callback func()) *GlobalShortcutController {
	return &GlobalShortcutController{
		registrar: registrar,
		callback:  callback,
	}
}

func (c *GlobalShortcutController) Set(raw string) (GlobalShortcutState, error) {
	normalized, err := NormalizeGlobalAccelerator(raw)
	if err != nil {
		return c.State(), err
	}
	if c.registrar == nil {
		return GlobalShortcutState{Accelerator: "", Registered: false, Supported: false}, nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	if normalized == "" {
		if c.registered && c.current != "" {
			if unregErr := c.registrar.Unregister(c.current); unregErr != nil && !isShortcutNotRegisteredError(unregErr) {
				c.lastErr = unregErr.Error()
				return c.stateLocked(), unregErr
			}
		}
		c.current = ""
		c.registered = false
		c.lastErr = ""
		return c.stateLocked(), nil
	}

	if normalized == c.current && c.registered {
		return c.stateLocked(), nil
	}

	prev := c.current
	wasRegistered := c.registered
	if wasRegistered && prev != "" {
		if unregErr := c.registrar.Unregister(prev); unregErr != nil && !isShortcutNotRegisteredError(unregErr) {
			c.lastErr = unregErr.Error()
			return c.stateLocked(), unregErr
		}
		c.registered = false
	}

	if regErr := c.registrar.Register(normalized, c.callback); regErr != nil {
		if wasRegistered && prev != "" {
			if rollbackErr := c.registrar.Register(prev, c.callback); rollbackErr == nil {
				c.current = prev
				c.registered = true
			} else {
				c.current = ""
				c.registered = false
			}
		} else {
			c.current = ""
			c.registered = false
		}
		c.lastErr = regErr.Error()
		return c.stateLocked(), regErr
	}

	c.current = normalized
	c.registered = true
	c.lastErr = ""
	return c.stateLocked(), nil
}

func (c *GlobalShortcutController) State() GlobalShortcutState {
	if c == nil || c.registrar == nil {
		return GlobalShortcutState{Accelerator: "", Registered: false, Supported: false}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.stateLocked()
}

func isShortcutNotRegisteredError(err error) bool {
	return err != nil && strings.Contains(strings.ToLower(err.Error()), "not registered")
}

func (c *GlobalShortcutController) stateLocked() GlobalShortcutState {
	return GlobalShortcutState{
		Accelerator: c.current,
		Registered:  c.registered,
		Supported:   c.registrar != nil,
		Error:       c.lastErr,
	}
}

func ConfigureGlobalShortcut(app *application.App, window *application.WebviewWindow, initialAccelerator string) *GlobalShortcutController {
	if app == nil || window == nil {
		return NewGlobalShortcutController(nil, nil)
	}
	ctrl := NewGlobalShortcutController(app.GlobalShortcut, func() {
		application.InvokeAsync(func() {
			ToggleMainWindow(app, window)
		})
	})
	if initialAccelerator != "" {
		if _, err := ctrl.Set(initialAccelerator); err != nil {
			app.Logger.Warn("global shortcut registration failed", "accelerator", initialAccelerator, "error", err)
		}
	}
	return ctrl
}
