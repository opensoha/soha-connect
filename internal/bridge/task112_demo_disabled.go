//go:build !task112_demo

package bridge

import "net/http"

func ValidateDemo() error                               { return nil }
func wrapTask112Demo(runtime http.Handler) http.Handler { return runtime }
