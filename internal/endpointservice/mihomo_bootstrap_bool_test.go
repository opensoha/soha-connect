package endpointservice

import "testing"

func TestValidateMihomoNodeBoolsRejectsWeakTypes(t *testing.T) {
	for _, tc := range []struct {
		name string
		node map[string]any
		ok   bool
	}{
		{"valid bools", map[string]any{"skip-cert-verify": false, "udp": true, "tls": true}, true},
		{"absent bools", map[string]any{"type": "socks5"}, true},
		{"string skip-cert-verify", map[string]any{"skip-cert-verify": "true"}, false},
		{"int skip-cert-verify", map[string]any{"skip-cert-verify": 1}, false},
		{"string udp", map[string]any{"udp": "true"}, false},
		{"string tls", map[string]any{"tls": "true"}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := validateMihomoNodeBools(tc.node)
			if tc.ok && err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if !tc.ok && err == nil {
				t.Fatalf("expected error for %#v", tc.node)
			}
		})
	}
}
