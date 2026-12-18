package endpointservice

import (
	"errors"
	"io"
	"net"
	"os"
	"sync"
	"testing"

	"github.com/opensoha/soha-connect/internal/cleanup"
)

func closeFixture(t testing.TB, resource io.Closer) {
	t.Helper()
	if err := resource.Close(); err != nil && !errors.Is(err, net.ErrClosed) && !errors.Is(err, os.ErrClosed) {
		t.Errorf("close %T: %v", resource, err)
	}
}

// Hijacked HTTP streams and accepted sockets outlive their listeners.
func fixtureStreams(t *testing.T) func(net.Conn, func()) {
	var mu sync.Mutex
	var workers sync.WaitGroup
	active := make(map[net.Conn]struct{})
	t.Cleanup(func() {
		mu.Lock()
		pending := active
		active = nil
		mu.Unlock()
		for c := range pending {
			closeFixture(t, c)
		}
		workers.Wait()
	})
	return func(c net.Conn, run func()) {
		mu.Lock()
		defer mu.Unlock()
		if active == nil {
			cleanup.Close(c)
			return
		}
		active[c] = struct{}{}
		workers.Go(func() {
			defer func() {
				mu.Lock()
				_, owned := active[c]
				delete(active, c)
				mu.Unlock()
				if owned {
					closeFixture(t, c)
				}
			}()
			run()
		})
	}
}

func serveFixtureTCP(t *testing.T, listener net.Listener, handler func(net.Conn)) {
	start := fixtureStreams(t)
	done := make(chan struct{})
	t.Cleanup(func() {
		closeFixture(t, listener)
		<-done
	})
	go func() {
		defer close(done)
		for {
			c, err := listener.Accept()
			if err != nil {
				return
			}
			start(c, func() { handler(c) })
		}
	}()
}
