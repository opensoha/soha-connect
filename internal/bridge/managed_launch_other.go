//go:build !darwin || !cgo

package bridge

import "context"

func manageMacNetworkService(context.Context, string) (string, error) { return "unavailable", nil }
