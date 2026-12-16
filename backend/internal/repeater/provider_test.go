package repeater

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type beaconTransport func(*http.Request) (*http.Response, error)

func (send beaconTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	return send(r)
}

func beaconResponse(status int, body string) (*http.Response, error) {
	return &http.Response{
		StatusCode: status,
		Header:     make(http.Header),
		Body:       io.NopCloser(strings.NewReader(body)),
	}, nil
}

const (
	beaconOrigin = "https://beacon.example"
	testUUID     = "11111111-2222-3333-4444-555555555555"
)

func TestBeaconOriginsAndDialGuard(t *testing.T) {
	for _, base := range []string{
		"", "http://beacon.example", "https://user@beacon.example", "https://beacon.example?key=value",
		"https://beacon.example/other", "https://beacon.example#fragment", "https://beacon.example:8080",
		"https://localhost", "https://alias.localhost", "https://127.0.0.1", "https://[::1]",
	} {
		if New(base) != nil {
			t.Errorf("accepted invalid origin %s", base)
		}
	}
	c := New("HTTPS://Beacon.Example:443/")
	if c == nil || c.http.Transport.(*http.Transport).Proxy != nil {
		t.Fatal("expected HTTPS direct transport")
	}
	for _, addr := range []string{
		"127.0.0.1:443", "192.168.0.2:443", "172.16.0.1:443", "10.1.0.9:443",
		"169.254.169.254:443", "100.64.2.3:443", "[::1]:443", "[fc00::1]:443",
		"[::ffff:127.0.0.1]:443", "[64:ff9b::a00:1]:443", "0.0.0.0:443", "8.8.8.8:80",
	} {
		if publicAddress(addr) {
			t.Errorf("accepted nonpublic target %s", addr)
		}
	}
	if !publicAddress("8.8.8.8:443") || !publicAddress("[2606:4700:4700::1111]:443") {
		t.Fatal("public HTTPS target rejected")
	}
}

func TestIndexRowsBoundedBeforeAppend(t *testing.T) {
	var rows indexItems
	body := "[" + strings.Repeat("{},", 2000) + "{}]"
	if err := rows.UnmarshalJSON([]byte(body)); err == nil || len(rows) != 2000 {
		t.Fatal("oversized index did not stop at the page limit")
	}
}

func TestBeaconPagedLookupAndCache(t *testing.T) {
	key := strings.Repeat("ab", 32)
	c := New(beaconOrigin)
	var calls atomic.Int32
	c.http.Transport = beaconTransport(func(r *http.Request) (*http.Response, error) {
		calls.Add(1)
		if r.Method != "GET" || r.URL.Host != "beacon.example" || r.Body != nil ||
			strings.Contains(strings.ToLower(r.URL.String()), key) || r.Header.Get("Authorization") != "" {
			return nil, errors.New("unexpected outbound request")
		}
		switch r.URL.RequestURI() {
		case "/api/v1/nodes?type=2&limit=2000":
			return beaconResponse(200, `{"items":[{"nodeType":1}],"hasMore":true,"nextPageCursor":"forward+1/"}`)
		case "/api/v1/nodes?type=2&limit=2000&pageCursor=forward%2B1%2F":
			return beaconResponse(200, fmt.Sprintf(`{"items":[{"id":"%s","nodeType":2,"publicKey":"%s"}]}`, testUUID, key))
		case "/api/v1/nodes/" + testUUID:
			return beaconResponse(200, fmt.Sprintf(`{"id":"%s","publicKey":"%s","nodeType":2,"firstSeen":1700000000000}`, testUUID, key))
		default:
			return nil, errors.New("unexpected provider path")
		}
	})
	if _, err := c.Lookup(t.Context(), key[:8]); !errors.Is(err, ErrNotFound) || calls.Load() != 0 {
		t.Fatal("a partial key reached the provider")
	}
	results := make(chan bool, 6)
	for range cap(results) {
		go func() {
			d, err := c.Lookup(t.Context(), strings.ToUpper(key))
			results <- err == nil && d.FirstSeen == 1700000000000
		}()
	}
	for range cap(results) {
		if !<-results {
			t.Fatal("concurrent lookup failed")
		}
	}
	if _, err := c.Lookup(t.Context(), strings.Repeat("cd", 32)); !errors.Is(err, ErrNotFound) || calls.Load() != 3 {
		t.Fatal("index and detail requests were not shared")
	}
	cached := c.details[key]
	cached.expires = time.Now().Add(-time.Second)
	c.details[key] = cached
	if _, err := c.Lookup(t.Context(), key); err != nil || calls.Load() != 4 {
		t.Fatal("expired detail should refresh against the warm index")
	}
}

func TestBeaconRejectsAmbiguousAndMismatchedIdentity(t *testing.T) {
	key := strings.Repeat("ab", 32)
	other := strings.Repeat("cd", 32)
	for _, duplicate := range []bool{true, false} {
		c := New(beaconOrigin)
		calls := 0
		c.http.Transport = beaconTransport(func(r *http.Request) (*http.Response, error) {
			calls++
			if calls == 1 {
				items := fmt.Sprintf(`{"id":"%s","nodeType":2,"publicKey":"%s"}`, testUUID, key)
				if duplicate {
					items += fmt.Sprintf(`,{"id":"22222222-2222-3333-4444-555555555555","nodeType":2,"publicKey":"%s"}`, key)
				}
				return beaconResponse(200, `{"items":[`+items+`]}`)
			}
			return beaconResponse(200, fmt.Sprintf(`{"id":"%s","publicKey":"%s","nodeType":2}`, testUUID, other))
		})
		_, err := c.Lookup(t.Context(), key)
		if duplicate && (!errors.Is(err, ErrNotFound) || calls != 1) ||
			!duplicate && (!errors.Is(err, ErrUnavailable) || calls != 2) {
			t.Fatal("unconfirmed identity accepted")
		}
	}
}

func TestBeaconBudgetRedirectsAndBackoff(t *testing.T) {
	for _, status := range []int{200, 302, 429, 503} {
		c := New(beaconOrigin)
		calls := 0
		c.http.Transport = beaconTransport(func(r *http.Request) (*http.Response, error) {
			calls++
			resp, _ := beaconResponse(status, "invalid")
			resp.Header.Set("Location", "https://another.example")
			resp.Header.Set("Retry-After", "120")
			return resp, nil
		})
		for range 2 {
			if _, err := c.Lookup(t.Context(), strings.Repeat("ab", 32)); !errors.Is(err, ErrUnavailable) {
				t.Fatal("provider failure not isolated")
			}
		}
		if calls != 1 || (status == 429 && time.Until(c.retryAt) < 90*time.Second) {
			t.Fatal("provider backoff failed")
		}
		c.retryAt = time.Time{}
		c.remaining = 0
		if _, err := c.Lookup(t.Context(), strings.Repeat("ab", 32)); !errors.Is(err, ErrUnavailable) || calls != 1 {
			t.Fatal("exceeded request budget")
		}
	}
}

func TestBeaconCancellation(t *testing.T) {
	c := New(beaconOrigin)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	c.http.Transport = beaconTransport(func(r *http.Request) (*http.Response, error) {
		cancel()
		<-r.Context().Done()
		return nil, r.Context().Err()
	})
	if _, err := c.Lookup(ctx, strings.Repeat("ab", 32)); !errors.Is(err, context.Canceled) || !c.retryAt.IsZero() {
		t.Fatal("cancellation should not cause provider backoff")
	}
}
