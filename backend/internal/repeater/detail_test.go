package repeater

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestDetailRequiresExactRepeaterIdentity(t *testing.T) {
	key := strings.Repeat("ac", 32)
	for _, tc := range []struct {
		request, received string
		role              int
	}{
		{key, key[:12], 2}, {key, key[:62] + "ab", 2}, {key[:12], key[:12], 2},
		{key, key, 1}, {key, key, 3}, {key, key, 4},
	} {
		body := fmt.Sprintf(`{"publicKey":%q,"nodeType":%d}`, tc.received, tc.role)
		if _, err := decodeDetail([]byte(body), tc.request, time.Now()); !errors.Is(err, ErrUnavailable) {
			t.Fatal("accepted unverified repeater metadata")
		}
	}
}

func TestDetailKeepsOnlyVerifiedFieldsAndLatestObservation(t *testing.T) {
	key, peer := strings.Repeat("ac", 32), strings.Repeat("de", 32)
	now := time.UnixMilli(1800000000000)
	body := fmt.Sprintf(`{
		"publicKey":%q,"nodeType":2,"metadata":{"message":"do-not-forward"},"name":"do-not-forward",
		"firstSeen":1799990000000,"lastSeen":1799999999000,"lastAdvertAt":1799999998000,
		"supportsMultibytePaths":true,"supportsMultibyteTraces":false,"minFirmwareVersion":"1.14.0+",
		"clockCheckedAt":1799999998000,"clockDriftSeconds":-29,"iatas":[{"iata":"AAA"},{"iata":"AAA"},{"iata":"bad!"}],
		"neighbors":[
			{"publicKey":%q,"lastSeen":1799999999000,"observationCount":4,"snr":0},
			{"publicKey":%q,"lastSeen":1799999997000,"observationCount":80,"snr":-7},
			{"publicKey":%q,"lastSeen":1799999999000,"observationCount":1},
			{"publicKey":"de","lastSeen":1799999999000,"observationCount":3}
		],
		"meshmapper":{"iata":"AAA","fetchedAt":1799999999999,"admins":["do-not-forward"],
			"site":{"hardware":"RAK4631","power":"1 W","powerSource":"solar","heightM":12,"notes":"do-not-forward"},
			"scopes":[{"scope":"aaa"},{"scope":"#aaa"},{"scope":"?"},{"scope":%q}],
			"range":{"disc":{"n":42,"newest":1799999000000,"p50Km":0,"p95Km":5.2,"maxKm":7.1},
			         "firstHop":{"n":43,"newest":1799999000000,"p95Km":5.2,"maxKm":7.1}}}
	}`, key, peer, strings.ToUpper(peer), key, peer)
	d, err := decodeDetail([]byte(body), strings.ToUpper(key), now)
	if err != nil || d.Minimum != "1.14.0+" || d.Paths == nil || !*d.Paths || d.Traces == nil || *d.Traces ||
		d.ClockDrift == nil || *d.ClockDrift != -29 || d.LastAdvert != 1799999998000 || strings.Join(d.IATAs, ",") != "AAA" {
		t.Fatal("capabilities, timestamps or region validation failed")
	}
	if len(d.Neighbors) != 1 || d.Neighbors[0].Key != strings.ToUpper(peer) || d.Neighbors[0].Observations != 4 ||
		d.Neighbors[0].SNR == nil || *d.Neighbors[0].SNR != 0 {
		t.Fatal("expected the newest observation, with measured zero signal preserved")
	}
	s := d.MeshMapper
	if s == nil || s.Hardware != "RAK4631" || s.Power != "1 W" || s.HeightM == nil || *s.HeightM != 12 ||
		strings.Join(s.Scopes, ",") != "#aaa" || s.Discovery == nil || s.Discovery.P50KM != 0 || s.FirstHop != nil {
		t.Fatal("site metadata or distinction between absent and measured zero lost")
	}
	data, err := json.Marshal([]any{d, s, d.Neighbors})
	if err != nil {
		t.Fatal(err)
	}
	for _, blocked := range []string{key, peer, "publickey", "metadata", "do-not-forward", "admins", "notes"} {
		if strings.Contains(strings.ToLower(string(data)), blocked) {
			t.Fatal("unexpected private field in public metadata")
		}
	}
}

func TestDetailDropsInvalidMeasurementsAndStaleSites(t *testing.T) {
	now := time.UnixMilli(1800000000000)
	for _, block := range []string{
		`{"n":25,"newest":1799999990000,"p50Km":1,"p95Km":null,"maxKm":10}`,
		`{"n":25,"newest":1799999990000,"p50Km":1,"p95Km":5}`,
		`{"n":25,"newest":1799999990000,"p50Km":8,"p95Km":5,"maxKm":10}`,
		`{"n":25,"newest":1799999990000,"p50Km":1,"p95Km":2,"maxKm":1001}`,
		`{"n":19,"newest":1799999990000,"p50Km":1,"p95Km":2,"maxKm":3}`,
		`{"n":25,"newest":1800000000000,"p50Km":1,"p95Km":2,"maxKm":3}`,
	} {
		body := fmt.Sprintf(`{"iata":"AAA","fetchedAt":1799999999999,"range":{"disc":%s}}`, block)
		if s := importedSite([]byte(body), now); s == nil || s.Discovery != nil {
			t.Fatal("invalid distance block accepted or unrelated fields lost")
		}
	}
	if CleanSite(Site{IATA: "AAA", FetchedAt: now.Add(-73 * time.Hour).UnixMilli()}, now) != nil {
		t.Fatal("stale site displayed")
	}
	if s := CleanSite(Site{
		FetchedAt: now.UnixMilli(), Hardware: strings.Repeat("ab", 16), Power: "secret", Antenna: "https://example.org",
		PowerSource: "unknown", Scopes: []string{"secret", "a,b", "?"}, HeightM: new(float64),
	}, now); s == nil || s.Hardware != "" || s.Power != "" || s.Antenna != "" || s.PowerSource != "" || len(s.Scopes) != 0 {
		t.Fatal("untrusted optional metadata leaked")
	}
}
