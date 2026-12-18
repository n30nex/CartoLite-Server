package repeater

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/n30nex/cartolite-server/backend/internal/scopes"
)

const (
	mapperTTL     = 30 * time.Minute
	mapperTimeout = 8 * time.Second
	mapperBytes   = 8 << 20
	mapperRows    = 10_000
)

var (
	mapperRegion = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$`)
	mapperKey    = regexp.MustCompile(`^[!-~]{1,256}$`)
)

// MeshMapper owns a single credential and geographical scope. Only parsed
// site fields are retained, in memory. A nil catalogue denotes a failed read.
type MeshMapper struct {
	endpoint string
	apiKey   string
	http     *http.Client

	mu      sync.Mutex
	sites   map[string]*Site
	next    time.Time
	loading chan struct{}
}

// NewMeshMapper accepts a regional or group subdomain, never a caller URL.
// An empty region disables direct reads, even if a key is used elsewhere.
func NewMeshMapper(region, key string) (*MeshMapper, error) {
	region = strings.TrimSpace(region)
	if region == "" {
		return nil, nil
	}
	if !mapperRegion.MatchString(region) {
		return nil, errors.New("MESHMAPPER_REGION must be a single regional or group subdomain")
	}
	if !mapperKey.MatchString(key) {
		return nil, errors.New("MESHMAPPER_REGION requires a valid MESHMAPPER_API_KEY")
	}
	return &MeshMapper{
		endpoint: "https://" + strings.ToLower(region) + ".meshmapper.net/get_repeaters.php",
		apiKey:   key,
		http:     newDirectoryHTTP(),
	}, nil
}

// Lookup matches only a full station identity locally. A cancelled viewer can
// stop waiting without cancelling the shared refresh. Returned sites are immutable.
func (m *MeshMapper) Lookup(ctx context.Context, key string) (*Site, error) {
	if m == nil {
		return nil, ErrUnavailable
	}
	if !scopes.FullKey(key) {
		return nil, ErrNotFound
	}
	ctx, cancel := context.WithTimeout(ctx, mapperTimeout)
	defer cancel()
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		m.mu.Lock()
		if time.Now().Before(m.next) {
			available, site := m.sites != nil, m.sites[key]
			m.mu.Unlock()
			if !available {
				return nil, ErrUnavailable
			}
			if site == nil {
				return nil, ErrNotFound
			}
			return site, nil
		}
		if m.loading == nil {
			m.sites = nil
			m.loading = make(chan struct{})
			go m.refresh()
		}
		done := m.loading
		m.mu.Unlock()
		select {
		case <-done:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func (m *MeshMapper) refresh() {
	ctx, cancel := context.WithTimeout(context.Background(), mapperTimeout)
	defer cancel()
	sites, next := m.fetch(ctx)
	m.mu.Lock()
	m.sites, m.next = sites, next
	close(m.loading)
	m.loading = nil
	m.mu.Unlock()
}

func (m *MeshMapper) fetch(ctx context.Context) (map[string]*Site, time.Time) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, m.endpoint, nil)
	if err != nil {
		return nil, time.Now().Add(mapperTTL)
	}
	req.Header.Set("X-API-Key", m.apiKey)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "CartoLite-Repeater/1")
	resp, err := m.http.Do(req)
	if err != nil {
		slog.Warn("MeshMapper repeater directory unavailable")
		return nil, time.Now().Add(5 * time.Minute)
	}
	defer resp.Body.Close()
	now := time.Now()
	if resp.StatusCode == http.StatusOK {
		if sites := decodeMapperSites(resp.Body, now); sites != nil && ctx.Err() == nil {
			return sites, now.Add(mapperTTL)
		}
	}
	// Never log the request, provider body, headers or transport error.
	slog.Warn("MeshMapper repeater directory refresh failed", "status", resp.StatusCode)
	delay := 5 * time.Minute
	switch resp.StatusCode {
	case http.StatusUnauthorized, http.StatusForbidden, http.StatusNotFound:
		delay = mapperTTL
	}
	raw := resp.Header.Get("Retry-After")
	if seconds, err := strconv.ParseUint(raw, 10, 64); err == nil {
		const maxSeconds = uint64((1<<63 - 1) / time.Second)
		delay = max(delay, time.Duration(min(seconds, maxSeconds))*time.Second)
	} else if date, err := http.ParseTime(raw); err == nil {
		delay = max(delay, date.Sub(now))
	}
	return nil, now.Add(delay)
}

// Stream the entire export before publishing any records. Partial documents
// cannot establish uniqueness. A duplicate invalidates all rows for that key.
func decodeMapperSites(body io.Reader, now time.Time) map[string]*Site {
	limited := &io.LimitedReader{R: body, N: mapperBytes + 1}
	dec := json.NewDecoder(limited)
	if tok, err := dec.Token(); err != nil || tok != json.Delim('[') {
		return nil
	}
	sites := make(map[string]*Site)
	for i := 0; dec.More(); i++ {
		var row mapperRow
		if i >= mapperRows || dec.Decode(&row) != nil {
			return nil
		}
		key := strings.ToUpper(row.Key)
		if !scopes.FullKey(key) {
			continue
		}
		if _, duplicate := sites[key]; duplicate {
			sites[key] = nil
		} else {
			sites[key] = row.site(now)
		}
	}
	if tok, err := dec.Token(); err != nil || tok != json.Delim(']') {
		return nil
	}
	if _, err := dec.Token(); err != io.EOF || limited.N == 0 {
		return nil
	}
	return sites
}

// Decode optional fields independently. A malformed measurement must not
// suppress valid hardware details. Never copy comments or uploaded contacts.
type mapperRow struct {
	Key         string          `json:"hex_id"`
	IATA        json.RawMessage `json:"iata"`
	Enabled     json.RawMessage `json:"enabled"`
	HeightM     json.RawMessage `json:"height_m"`
	HeightASLM  json.RawMessage `json:"height_asl_m"`
	PowerSource json.RawMessage `json:"power_source"`
	Carpeater   json.RawMessage `json:"is_carpeater"`
	Hardware    json.RawMessage `json:"hardware"`
	Antenna     json.RawMessage `json:"antenna"`
	Power       json.RawMessage `json:"power"`
	Range       json.RawMessage `json:"range"`
	Scopes      json.RawMessage `json:"scopes"`
}

func mapperValue[T any](raw json.RawMessage) T {
	var value T
	if len(raw) == 0 || len(raw) > 512 || json.Unmarshal(raw, &value) != nil {
		var zero T
		return zero
	}
	return value
}

func mapperRange(raw json.RawMessage, now time.Time) *Range {
	var r struct {
		N      int64    `json:"n"`
		Newest int64    `json:"newest"`
		P50    *float64 `json:"p50_km"`
		P95    *float64 `json:"p95_km"`
		Max    *float64 `json:"max_km"`
	}
	if json.Unmarshal(raw, &r) != nil || r.Newest <= 0 || r.Newest > now.Unix() ||
		r.P50 == nil || r.P95 == nil || r.Max == nil {
		return nil
	}
	return &Range{N: r.N, Newest: r.Newest * 1000, P50KM: *r.P50, P95KM: *r.P95, MaxKM: *r.Max}
}

func (row *mapperRow) site(now time.Time) *Site {
	if mapperValue[int](row.Enabled) != 1 {
		return nil
	}
	s := Site{
		IATA:        strings.ToUpper(mapperValue[string](row.IATA)),
		FetchedAt:   now.UnixMilli(),
		HeightM:     mapperValue[*float64](row.HeightM),
		HeightASLM:  mapperValue[*float64](row.HeightASLM),
		PowerSource: mapperValue[string](row.PowerSource),
		Hardware:    mapperValue[string](row.Hardware),
		Antenna:     mapperValue[string](row.Antenna),
		Power:       mapperValue[string](row.Power),
	}
	if flag := mapperValue[*int](row.Carpeater); flag != nil && (*flag == 0 || *flag == 1) {
		mobile := *flag == 1
		s.Carpeater = &mobile
	}
	var ranges struct {
		Discovery json.RawMessage `json:"disc"`
		FirstHop  json.RawMessage `json:"first_hop"`
	}
	if len(row.Range) <= 8192 && json.Unmarshal(row.Range, &ranges) == nil {
		s.Discovery = mapperRange(ranges.Discovery, now)
		s.FirstHop = mapperRange(ranges.FirstHop, now)
	}
	// Only recent settings from a repeater report or upload qualify.
	// Forwarding counters and observed traffic are not configuration.
	var entries []struct {
		Name     string `json:"scope"`
		Reported int64  `json:"reported_at"`
		Uploaded int64  `json:"uploaded_at"`
	}
	if len(row.Scopes) <= 32<<10 && json.Unmarshal(row.Scopes, &entries) == nil && len(entries) <= scopes.MaxNames {
		since := now.Add(-30 * 24 * time.Hour).Unix()
		for _, e := range entries {
			if e.Reported >= since && e.Reported <= now.Unix() || e.Uploaded >= since && e.Uploaded <= now.Unix() {
				s.Scopes = append(s.Scopes, e.Name)
			}
		}
	}
	return CleanSite(s, now)
}
