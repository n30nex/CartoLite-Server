package repeater

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

var (
	ErrUnavailable = errors.New("repeater directory unavailable")
	ErrNotFound    = errors.New("repeater not in directory")
	originPattern  = regexp.MustCompile(`^https://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?::443)?/?$`)
	beaconKey      = regexp.MustCompile(`^[a-f0-9]{64}$`)
	beaconID       = regexp.MustCompile(`(?i)^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)
)

const (
	maxIndexPages = 8
	maxDetails    = 64
)

type cachedDetail struct {
	detail  Detail
	err     error
	expires time.Time
}

// One client per process. Misses are serialised, including the initial shared
// index walk. A cancelled waiter never starts its own upstream request.
type Client struct {
	base         string
	http         *http.Client
	gate         chan struct{}
	pending      chan struct{}
	index        map[string]string
	indexExpires time.Time
	details      map[string]cachedDetail
	retryAt      time.Time
	budgetReset  time.Time
	remaining    int
}

// New accepts a public Beacon HTTPS origin only. No network traffic occurs
// until a user opens an eligible repeater. Invalid or empty settings disable it.
func New(base string) *Client {
	base = strings.ToLower(strings.TrimSpace(base))
	if len(base) > 265 || !originPattern.MatchString(base) {
		return nil
	}
	u, err := url.Parse(base)
	if err != nil || strings.HasSuffix(u.Hostname(), ".localhost") || strings.HasSuffix(u.Hostname(), ".local") {
		return nil
	}
	return &Client{
		base:    "https://" + u.Host + "/api/v1/nodes",
		http:    newDirectoryHTTP(),
		gate:    make(chan struct{}, 1),
		pending: make(chan struct{}, 12),
		details: make(map[string]cachedDetail),
	}
}

// Each directory gets a separate transport. Never delegate lookups to an
// environment proxy or forward credentials to a redirect destination.
func newDirectoryHTTP() *http.Client {
	dialer := net.Dialer{
		Timeout: 3 * time.Second,
		ControlContext: func(_ context.Context, _, addr string, _ syscall.RawConn) error {
			// Check the actual address after DNS resolution and before connect.
			if !publicAddress(addr) {
				return ErrUnavailable
			}
			return nil
		},
	}
	return &http.Client{
		Transport: &http.Transport{
			DialContext:            dialer.DialContext,
			IdleConnTimeout:        30 * time.Second,
			TLSHandshakeTimeout:    3 * time.Second,
			MaxResponseHeaderBytes: 32 << 10,
		},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

var reserved = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"),
}

func publicAddress(addr string) bool {
	endpoint, err := netip.ParseAddrPort(addr)
	ip := endpoint.Addr().Unmap()
	if err != nil || endpoint.Port() != 443 || !ip.IsGlobalUnicast() || ip.IsPrivate() ||
		(ip.Is6() && ip.As16()[0]&0xe0 != 0x20) {
		return false
	}
	for _, network := range reserved {
		if network.Contains(ip) {
			return false
		}
	}
	return true
}

// Lookup only transmits provider-issued cursors and UUIDs. CartoLite's private
// station keys are matched locally and never included in request URLs or errors.
// The caller must treat slices in the returned detail as read-only.
func (c *Client) Lookup(ctx context.Context, key string) (Detail, error) {
	if c == nil {
		return Detail{}, ErrUnavailable
	}
	key = strings.ToLower(key)
	if !beaconKey.MatchString(key) {
		return Detail{}, ErrNotFound
	}
	select {
	case c.pending <- struct{}{}:
		defer func() { <-c.pending }()
	default:
		return Detail{}, ErrUnavailable
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	select {
	case c.gate <- struct{}{}:
		defer func() { <-c.gate }()
	case <-ctx.Done():
		return Detail{}, ctx.Err()
	}
	if err := ctx.Err(); err != nil {
		return Detail{}, err
	}
	now := time.Now()
	if cached, ok := c.details[key]; ok && now.Before(cached.expires) {
		return cached.detail, cached.err
	}
	if !now.Before(c.indexExpires) {
		index, err := c.loadIndex(ctx)
		if err != nil {
			return Detail{}, err
		}
		c.index, c.indexExpires = index, now.Add(10*time.Minute)
		clear(c.details)
	}
	id := c.index[key]
	if id == "" {
		return Detail{}, ErrNotFound
	}
	body, err := c.read(ctx, "/"+id, 512<<10)
	var detail Detail
	expires := now.Add(5 * time.Minute)
	if err == nil {
		var ref struct{ ID string }
		if json.Unmarshal(body, &ref) != nil || ref.ID != id {
			c.retryAt = now.Add(30 * time.Second)
			return Detail{}, ErrUnavailable
		}
		detail, err = decodeDetail(body, key, time.Now())
		if err != nil {
			return Detail{}, ErrUnavailable
		}
	} else if errors.Is(err, ErrNotFound) {
		expires = now.Add(time.Minute)
	} else {
		return Detail{}, err
	}
	if len(c.details) >= maxDetails {
		var oldest string
		for k, item := range c.details {
			if oldest == "" || item.expires.Before(c.details[oldest].expires) {
				oldest = k
			}
		}
		delete(c.details, oldest)
	}
	c.details[key] = cachedDetail{detail, err, expires}
	return detail, err
}

type indexItem struct {
	ID, PublicKey string
	NodeType      int
}

type indexItems []indexItem

// Decode one row at a time so a small body full of empty rows cannot
// allocate an arbitrarily large slice before the page limit is checked.
func (items *indexItems) UnmarshalJSON(data []byte) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	if tok, err := dec.Token(); err != nil || tok != json.Delim('[') || *items != nil {
		return ErrUnavailable
	}
	*items = make(indexItems, 0)
	for dec.More() {
		var item indexItem
		if len(*items) == 2000 || dec.Decode(&item) != nil {
			return ErrUnavailable
		}
		*items = append(*items, item)
	}
	_, err := dec.Token()
	return err
}

func (c *Client) loadIndex(ctx context.Context) (map[string]string, error) {
	index := make(map[string]string)
	cursor := ""
	for page := 0; page < maxIndexPages; page++ {
		body, err := c.read(ctx, "?type=2&limit=2000"+cursor, 3<<20)
		if err != nil {
			return nil, err
		}
		var list struct {
			Items          indexItems
			HasMore        bool
			NextPageCursor string
			NextCursor     int64
		}
		if json.Unmarshal(body, &list) != nil || list.Items == nil {
			c.retryAt = time.Now().Add(time.Minute)
			return nil, ErrUnavailable
		}
		for _, item := range list.Items {
			k := strings.ToLower(item.PublicKey)
			if item.NodeType != 2 || !beaconKey.MatchString(k) || !beaconID.MatchString(item.ID) {
				continue
			}
			if existing, ok := index[k]; ok && existing != item.ID {
				index[k] = "" // Ambiguous, even if a later page repeats it.
				continue
			}
			index[k] = item.ID
		}
		if !list.HasMore {
			return index, nil
		}
		var next string
		if list.NextPageCursor != "" && len(list.NextPageCursor) <= 512 {
			next = "&pageCursor=" + url.QueryEscape(list.NextPageCursor)
		} else if list.NextCursor > 0 {
			next = "&cursor=" + strconv.FormatInt(list.NextCursor, 10)
		}
		if next == "" || next == cursor || len(list.Items) == 0 {
			c.retryAt = time.Now().Add(time.Minute)
			return nil, ErrUnavailable
		}
		cursor = next
	}
	// A truncated index cannot establish uniqueness.
	c.retryAt = time.Now().Add(10 * time.Minute)
	return nil, ErrUnavailable
}

func (c *Client) read(ctx context.Context, suffix string, limit int64) ([]byte, error) {
	now := time.Now()
	if !now.Before(c.budgetReset) {
		c.budgetReset, c.remaining = now.Add(time.Minute), 60
	}
	if now.Before(c.retryAt) || c.remaining <= 0 {
		return nil, ErrUnavailable
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base+suffix, nil)
	if err != nil {
		return nil, ErrUnavailable
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "CartoLite-Repeater/1")
	c.remaining--
	resp, err := c.http.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		c.retryAt = now.Add(30 * time.Second)
		return nil, ErrUnavailable
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound && strings.HasPrefix(suffix, "/") {
		return nil, ErrNotFound
	}
	if resp.StatusCode != http.StatusOK {
		delay := time.Minute
		raw := resp.Header.Get("Retry-After")
		if seconds, err := strconv.Atoi(raw); err == nil {
			delay = time.Duration(max(60, min(seconds, 3600))) * time.Second
		} else if date, err := http.ParseTime(raw); err == nil {
			delay = max(delay, min(date.Sub(now), time.Hour))
		}
		c.retryAt = now.Add(delay)
		return nil, ErrUnavailable
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err != nil || int64(len(body)) > limit {
		c.retryAt = now.Add(30 * time.Second)
		return nil, ErrUnavailable
	}
	return body, nil
}
