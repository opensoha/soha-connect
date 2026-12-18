package endpointservice

import (
	"testing"
	"time"
)

func TestDarwinTTLSRemovalUsesRecordedAdapterAndPayload(t *testing.T) {
	_, _, p := passwordFixture(t)
	a := EAPAdapter{ID: "removed", Medium: "wifi"}
	raw, err := renderEAPMobileconfig(p, "device-1", EAPCertificateResult{}, nil, "", 0, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	expected, err := parseEAPPlist(raw)
	if err != nil {
		t.Fatal(err)
	}
	installed := installedEAPProfileFixture(expected)
	if err := matchDarwinEAPPasswordProfile(installed, p, "device-1", a, true); err != nil {
		t.Fatal(err)
	}
	p.SSID = "unmanaged"
	if matchDarwinEAPPasswordProfile(installed, p, "device-1", a, true) == nil {
		t.Fatal("unowned profile accepted")
	}
}
