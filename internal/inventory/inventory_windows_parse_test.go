package inventory

import "testing"

func TestParseWindowsInventoryJSONChassisClassification(t *testing.T) {
	cases := []struct {
		name    string
		chassis string
		want    string
	}{
		{"unknown chassis stays unknown", "[2]", "unknown"},
		{"server rack chassis stays unknown", "[23]", "unknown"},
		{"desktop tower chassis", "[3]", "desktop"},
		{"laptop notebook chassis", "[10]", "laptop"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			raw := []byte(`{"systemEnclosure":[{"ChassisTypes":` + tc.chassis + `}]}`)
			got, _, err := parseWindowsInventoryJSON(raw)
			if err != nil {
				t.Fatal(err)
			}
			if got != tc.want {
				t.Fatalf("deviceType = %q, want %q", got, tc.want)
			}
		})
	}
}
