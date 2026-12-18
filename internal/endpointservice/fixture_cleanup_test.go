package endpointservice

import (
	"errors"
	"io"
	"net"
	"os"
	"testing"
)

func closeFixture(t testing.TB, resource io.Closer) {
	t.Helper()
	if err := resource.Close(); err != nil && !errors.Is(err, net.ErrClosed) && !errors.Is(err, os.ErrClosed) {
		t.Errorf("close %T: %v", resource, err)
	}
}
