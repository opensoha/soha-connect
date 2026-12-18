package cleanup

import (
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
)

// Close reports teardown failures without logging file paths, endpoints or credentials.
func Close(resource io.Closer) {
	if err := resource.Close(); err != nil && !errors.Is(err, net.ErrClosed) && !errors.Is(err, os.ErrClosed) {
		slog.Warn("resource close failed", "resource", fmt.Sprintf("%T", resource), "errorType", fmt.Sprintf("%T", err))
	}
}
