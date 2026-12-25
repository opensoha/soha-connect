package auth

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestPollDeviceTokenDistinguishesWaitingAndTerminalResponses(t *testing.T) {
	for _, tt := range []struct {
		code       string
		status     int
		wantStatus string
	}{
		{"authorization_pending", http.StatusConflict, "pending"},
		{"slow_down", http.StatusTooManyRequests, "pending"},
		{"rate_limited", http.StatusTooManyRequests, "pending"},
		{"device_authorization_cancelled", http.StatusConflict, "error"},
		{"device_authorization_closed", http.StatusConflict, "error"},
		{"device_already_claimed", http.StatusConflict, "error"},
	} {
		t.Run(tt.code, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Retry-After", "11")
				w.WriteHeader(tt.status)
				_, _ = fmt.Fprintf(w, `{"error":{"code":%q}}`, tt.code)
			}))
			defer upstream.Close()
			target, err := url.Parse(upstream.URL)
			if err != nil {
				t.Fatal(err)
			}
			result, actionErr := PollDeviceToken(t.Context(), upstream.Client(), target, "fixture-code", "fixture-verifier", "fixture-claim", 1)
			if actionErr != nil || result.Status != tt.wantStatus {
				t.Fatalf("poll result = %+v, error = %+v", result, actionErr)
			}
			if tt.wantStatus == "pending" && result.RetryAfter != 11 {
				t.Fatalf("pending retry = %d, want 11", result.RetryAfter)
			}
			if tt.wantStatus == "error" && (result.ErrorCode != tt.code || result.RetryAfter != 0) {
				t.Fatalf("terminal result = %+v", result)
			}
		})
	}
}
