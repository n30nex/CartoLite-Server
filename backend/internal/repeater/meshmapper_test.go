package repeater

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestMeshMapperConfiguration(t *testing.T) {
	if m, err := NewMeshMapper(" ", "fixture"); m != nil || err != nil {
		t.Fatal("a key alone must not enable a regional lookup")
	}
	for _, region := range []string{
		"https://abc", "abc.example", "abc.", "abc/path", "x@evil", "abc?key", "abc#other",
		"abc:443", "-abc", "abc-", "a b", "é", "abc\nabc", strings.Repeat("a", 64),
	} {
		if m, err := NewMeshMapper(region, "fixture"); m != nil || err == nil {
			t.Fatal("unsafe region")
		}
	}
	for _, key := range []string{"", " ", "foo bar", "test\r\nx: y", "t\x00", "å", strings.Repeat("a", 257)} {
		if m, err := NewMeshMapper("AAA", key); m != nil || err == nil || key != "" && key != " " && strings.Contains(err.Error(), key) {
			t.Fatal("unsafe credential accepted or echoed")
		}
	}
	m, err := NewMeshMapper(" AbC-1 ", "fixture")
	if err != nil || m.http.Transport.(*http.Transport).Proxy != nil ||
		m.endpoint != "https://abc-1.meshmapper.net/get_repeaters.php" {
		t.Fatal("expected normalized HTTPS group origin without a proxy")
	}
}

func TestMeshMapperPrivateRegionalExport(t *testing.T) {
	now := time.Unix(1800000000, 0)
	key := strings.Repeat("AB", 32)
	body := fmt.Sprintf(`[{
		"hex_id":%q,"enabled":1,"iata":"AAA","hardware":"Field Board","antenna":"5.8 dBi",
		"height_m":0,"height_asl_m":122.5,"power":"1 W","power_source":"solar","is_carpeater":0,
		"name":"private name","site_notes":"private notes","admins":["private admin"],
		"proven_neighbours":[{"key":"private neighbour"}],"lat":33,"lon":44,
		"range":{"disc":{"n":20,"newest":1799999999,"p50_km":0,"p95_km":5,"max_km":11},
			"first_hop":{"n":20,"newest":1799999999,"p95_km":7,"max_km":13}},
		"scopes":[{"scope":"aaa","reported_at":1799999999},{"scope":"bbb","uploaded_at":1799999999},
			{"scope":"ccc","observed_at":1799999999},{"scope":"ddd","reported_at":1800000001},
			{"scope":"old","uploaded_at":1700000000},{"scope":%q,"reported_at":1799999999}]
	}]`, strings.ToLower(key), key)
	site := decodeMapperSites(strings.NewReader(body), now)[key]
	if site == nil || site.IATA != "AAA" || site.Hardware != "Field Board" || site.Antenna != "5.8 dBi" ||
		site.Power != "1 W" || site.PowerSource != "solar" || site.HeightM == nil || *site.HeightM != 0 ||
		site.HeightASLM == nil || *site.HeightASLM != 122.5 || site.Carpeater == nil || *site.Carpeater ||
		site.FetchedAt != now.UnixMilli() || site.FirstHop != nil || site.Discovery == nil ||
		site.Discovery.Newest != 1799999999000 || site.Discovery.P50KM != 0 || site.Discovery.P95KM != 5 ||
		strings.Join(site.Scopes, ",") != "#aaa,#bbb" {
		t.Fatal("lost site data or included unverified measurements")
	}
	data, err := json.Marshal(site)
	if err != nil || strings.Contains(string(data), key) || strings.Contains(string(data), "private") ||
		strings.Contains(string(data), `"lat"`) || strings.Contains(string(data), `"lon"`) {
		t.Fatal("private fields exposed")
	}
}

func TestMeshMapperRejectsUnverifiedAndTruncatedExports(t *testing.T) {
	key := strings.Repeat("AB", 32)
	row := fmt.Sprintf(`{"hex_id":%q,"iata":"AAA","enabled":1}`, key)
	for _, body := range []string{
		"[" + row, "[" + row + "][]", "null", "{}", "[" + row + strings.Repeat(",{}", mapperRows) + "]",
		"[" + row + "]" + strings.Repeat(" ", mapperBytes),
	} {
		if decodeMapperSites(strings.NewReader(body), time.Now()) != nil {
			t.Fatal("incomplete or oversized export accepted")
		}
	}
	for _, extra := range []string{
		strings.Replace(row, key, key[:16], 1),
		strings.Replace(row, "1}", "2}", 1),
		strings.Replace(row, "1}", "0}", 1),
		row + "," + strings.ToLower(row) + "," + row,
		row + "," + strings.Replace(row, "1}", "0}", 1),
	} {
		sites := decodeMapperSites(strings.NewReader("["+extra+"]"), time.Now())
		if sites == nil || sites[key] != nil {
			t.Fatal("incomplete, ambiguous, or disabled identity accepted")
		}
	}
}

func TestMeshMapperSharesFetchAcrossViewers(t *testing.T) {
	m, _ := NewMeshMapper("BBB", "fixture")
	key := strings.Repeat("CD", 32)
	second := strings.Repeat("EF", 32)
	var calls atomic.Int32
	started := make(chan struct{})
	release := make(chan struct{})
	m.http.Transport = beaconTransport(func(req *http.Request) (*http.Response, error) {
		if calls.Add(1) == 1 {
			close(started)
		}
		if req.Method != "GET" || req.URL.String() != "https://bbb.meshmapper.net/get_repeaters.php" ||
			req.Header.Get("X-API-Key") != "fixture" || req.Body != nil || req.Header.Get("Authorization") != "" {
			return nil, errors.New("unexpected request")
		}
		select {
		case <-release:
		case <-req.Context().Done():
			return nil, req.Context().Err()
		}
		return beaconResponse(200, fmt.Sprintf(`[{"hex_id":%q,"iata":"AAA","enabled":1},{"hex_id":%q,"iata":"BBB","enabled":1}]`, key, second))
	})
	if _, err := m.Lookup(t.Context(), key[:12]); !errors.Is(err, ErrNotFound) || calls.Load() != 0 {
		t.Fatal("partial key triggered a request")
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	left := make(chan error, 1)
	go func() {
		_, err := m.Lookup(ctx, key)
		left <- err
	}()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("refresh did not start")
	}
	cancel()
	if !errors.Is(<-left, context.Canceled) {
		t.Fatal("cancelled viewer was blocked")
	}
	results := make(chan bool, 8)
	for range cap(results) {
		go func() {
			site, err := m.Lookup(t.Context(), key)
			results <- err == nil && site != nil && site.IATA == "AAA"
		}()
	}
	close(release)
	for range cap(results) {
		if !<-results {
			t.Fatal("shared lookup failed")
		}
	}
	if site, err := m.Lookup(t.Context(), second); err != nil || site == nil || site.IATA != "BBB" {
		t.Fatal("export did not cover a second station")
	}
	if _, err := m.Lookup(t.Context(), strings.Repeat("FF", 32)); !errors.Is(err, ErrNotFound) || calls.Load() != 1 {
		t.Fatal("cache miss caused another export")
	}
}

func TestMeshMapperRefreshFailuresDiscardExpiredSites(t *testing.T) {
	key := strings.Repeat("AC", 32)
	for _, status := range []int{200, 302, 401, 403, 429, 503} {
		m, _ := NewMeshMapper("AAA", "fixture")
		var calls atomic.Int32
		m.http.Transport = beaconTransport(func(req *http.Request) (*http.Response, error) {
			if calls.Add(1) == 1 {
				return beaconResponse(200, fmt.Sprintf(`[{"hex_id":%q,"enabled":1,"iata":"AAA"}]`, key))
			}
			resp, _ := beaconResponse(status, "private")
			resp.Header.Set("Location", "https://other.example")
			if status == 429 {
				resp.Header.Set("Retry-After", "10800")
			} else if status == 503 {
				resp.Header.Set("Retry-After", time.Now().UTC().Add(3*time.Hour).Format(http.TimeFormat))
			}
			return resp, nil
		})
		if site, err := m.Lookup(t.Context(), key); site == nil || err != nil || time.Until(m.next) < 29*time.Minute {
			t.Fatal("missing initial catalogue")
		}
		m.next = time.Now().Add(-time.Second)
		for range 2 {
			if site, err := m.Lookup(t.Context(), key); site != nil || err != ErrUnavailable {
				t.Fatal("returned stale site or leaked provider error")
			}
		}
		if calls.Load() != 2 || m.sites != nil || time.Until(m.next) < 4*time.Minute ||
			(status == 429 || status == 503) && time.Until(m.next) < 179*time.Minute {
			t.Fatal("redirect, cooldown or cache invalidation failure")
		}
	}
}
