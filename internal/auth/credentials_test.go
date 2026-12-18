package auth

import (
	"testing"
)

func TestRefreshTokenFromSetCookiesRequiresSecureHTTPSCookies(t *testing.T) {
	tests := []struct {
		name          string
		values        []string
		requireSecure bool
		wantToken     string
		wantError     bool
	}{
		{
			name:      "loopback HTTP accepts non-Secure refresh cookie",
			values:    []string{RefreshCookieName + "=refresh; Path=/api/v1/auth; HttpOnly"},
			wantToken: "refresh",
		},
		{
			name:          "HTTPS rejects non-Secure refresh cookie",
			values:        []string{RefreshCookieName + "=refresh; Path=/api/v1/auth; HttpOnly"},
			requireSecure: true,
			wantError:     true,
		},
		{
			name: "HTTPS rejects non-Secure protocol cookie",
			values: []string{
				RefreshCookieName + "=refresh; Path=/api/v1/auth; HttpOnly; Secure",
				ProtocolAccessCookieName + "=access; Path=/; HttpOnly",
			},
			requireSecure: true,
			wantError:     true,
		},
		{
			name: "HTTPS accepts Secure auth cookies",
			values: []string{
				RefreshCookieName + "=refresh; Path=/api/v1/auth; HttpOnly; Secure",
				ProtocolAccessCookieName + "=access; Path=/; HttpOnly; Secure",
			},
			requireSecure: true,
			wantToken:     "refresh",
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			token, err := RefreshTokenFromSetCookies(test.values, test.requireSecure)
			if (err != nil) != test.wantError || token != test.wantToken {
				t.Fatalf("refresh token = %q, error = %v", token, err)
			}
		})
	}
}
