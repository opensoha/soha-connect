package endpointservice

import (
	"net/netip"
	"testing"
)

func TestVerifyRouteSetRejectsUnexpectedUnicastRoute(t *testing.T) {
	t.Parallel()
	required := []string{"10.20.0.0/24"}
	allowed := []string{"100.96.0.2/32"}
	actual := []netip.Prefix{netip.MustParsePrefix("10.20.0.0/24"), netip.MustParsePrefix("100.96.0.2/32"), netip.MustParsePrefix("224.0.0.0/4"), netip.MustParsePrefix("255.255.255.255/32")}
	if err := verifyRouteSet(actual, required, allowed); err != nil {
		t.Fatal(err)
	}
	actual = append(actual, netip.MustParsePrefix("172.16.0.0/16"))
	if err := verifyRouteSet(actual, required, allowed); err == nil {
		t.Fatal("verifyRouteSet() accepted an unexpected route")
	}
}
