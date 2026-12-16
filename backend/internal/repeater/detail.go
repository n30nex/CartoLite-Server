// Package repeater validates optional directory evidence. Never serialize provider
// documents or foreign station identifiers to clients.
package repeater

import (
	"encoding/json"
	"math"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/n30nex/cartolite-server/backend/internal/scopes"
)

type Range struct {
	N      int64   `json:"n"`
	Newest int64   `json:"newest"`
	P50KM  float64 `json:"p50Km"`
	P95KM  float64 `json:"p95Km"`
	MaxKM  float64 `json:"maxKm"`
}

type Site struct {
	IATA        string   `json:"iata,omitempty"`
	FetchedAt   int64    `json:"fetchedAt"`
	HeightM     *float64 `json:"heightM,omitempty"`
	HeightASLM  *float64 `json:"heightAslM,omitempty"`
	PowerSource string   `json:"powerSource,omitempty"`
	Carpeater   *bool    `json:"carpeater,omitempty"`
	Hardware    string   `json:"hardware,omitempty"`
	Antenna     string   `json:"antenna,omitempty"`
	Power       string   `json:"power,omitempty"`
	Discovery   *Range   `json:"discovery,omitempty"`
	FirstHop    *Range   `json:"firstHop,omitempty"`
	Scopes      []string `json:"scopes,omitempty"`
}

type Neighbor struct {
	Key          string   `json:"-"`
	Observations int64    `json:"observations"`
	LastSeen     int64    `json:"lastSeen"`
	SNR          *float64 `json:"snr,omitempty"`
}

type Detail struct {
	FirstSeen   int64      `json:"firstSeen,omitempty"`
	LastSeen    int64      `json:"lastSeen,omitempty"`
	LastAdvert  int64      `json:"lastAdvertAt,omitempty"`
	Minimum     string     `json:"minFirmwareVersion,omitempty"`
	Paths       *bool      `json:"supportsMultibytePaths,omitempty"`
	Traces      *bool      `json:"supportsMultibyteTraces,omitempty"`
	ClockDrift  *int64     `json:"clockDriftSeconds,omitempty"`
	ClockCheck  int64      `json:"clockCheckedAt,omitempty"`
	IATAs       []string   `json:"regions,omitempty"`
	Stale       bool       `json:"stale,omitempty"`
	Neighbors   []Neighbor `json:"-"`
	MeshMapper  *Site      `json:"-"`
}

var (
	version = regexp.MustCompile(`^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\+?$`)
	code    = regexp.MustCompile(`^[A-Z0-9]{3,5}$`)
	model   = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9 +./()_°Ω-]{0,47}$`)
	token   = regexp.MustCompile(`(?i)[a-f0-9]{6}|([a-f0-9]{2}[ .-]){2}[a-f0-9]{2}|[a-z0-9]{21}|(token|password|secret|https?|\.\.)`)
	watts   = regexp.MustCompile(`(?i)^[0-9]{1,4}(\.[0-9]{1,3})? *(mw|w|dbm)$`)
)

func stamp(at int64, now time.Time) int64 {
	if at < 1_577_836_800_000 || at > now.UnixMilli() {
		return 0
	}
	return at
}

func bounded(n *float64, low, high float64) *float64 {
	if n == nil || math.IsNaN(*n) || *n < low || *n > high {
		return nil
	}
	return n
}

func safeModel(s string) string {
	s = strings.TrimSpace(s)
	if !model.MatchString(s) || token.MatchString(s) {
		return ""
	}
	return s
}

// CleanSite accepts the same narrow equipment and measurement schema from
// MeshMapper's regional catalogue or its public import in Beacon.
func CleanSite(s Site, now time.Time) *Site {
	if stamp(s.FetchedAt, now) == 0 || s.FetchedAt < now.Add(-72*time.Hour).UnixMilli() {
		return nil
	}
	if !code.MatchString(s.IATA) {
		s.IATA = ""
	}
	s.Hardware, s.Antenna = safeModel(s.Hardware), safeModel(s.Antenna)
	if !watts.MatchString(s.Power) {
		s.Power = ""
	}
	switch s.PowerSource {
	case "mains", "solar", "poe", "battery":
	default:
		s.PowerSource = ""
	}
	s.HeightM = bounded(s.HeightM, 0, 1000)
	s.HeightASLM = bounded(s.HeightASLM, -500, 10000)
	check := func(r *Range) *Range {
		if r == nil || r.N < 20 || r.N > 1_000_000_000 || stamp(r.Newest, now) == 0 ||
			r.Newest > s.FetchedAt || !(0 <= r.P50KM && r.P50KM <= r.P95KM && r.P95KM <= r.MaxKM && r.MaxKM <= 1000) {
			return nil
		}
		return r
	}
	s.Discovery, s.FirstHop = check(s.Discovery), check(s.FirstHop)
	var names []string
	seen := make(map[string]bool)
	for _, raw := range s.Scopes {
		if name, ok := scopes.Name(raw); ok && !token.MatchString(name) && !seen[name] {
			names = append(names, name)
			seen[name] = true
			if len(names) == 32 {
				break
			}
		}
	}
	s.Scopes = names
	if s.Hardware == "" && s.Antenna == "" && s.Power == "" && s.PowerSource == "" && s.HeightM == nil && s.HeightASLM == nil &&
		s.Carpeater == nil && s.Discovery == nil && s.FirstHop == nil && len(names) == 0 && s.IATA == "" {
		return nil
	}
	return &s
}

func decodeDetail(body []byte, key string, now time.Time) (Detail, error) {
	var row struct {
		PublicKey               string
		NodeType                int
		FirstSeen               int64
		LastSeen                int64
		LastAdvertAt            int64
		MinFirmwareVersion      string
		SupportsMultibytePaths  *bool
		SupportsMultibyteTraces *bool
		ClockDriftSeconds       *int64
		ClockCheckedAt          int64
		Stale                   bool
		IATAs                   []struct{ IATA string }
		Neighbors               []struct {
			PublicKey        string
			ObservationCount int64
			LastSeen         int64
			SNR              *float64
		}
		MeshMapper json.RawMessage
	}
	key = strings.ToUpper(key)
	if json.Unmarshal(body, &row) != nil || !scopes.FullKey(key) || row.NodeType != 2 || strings.ToUpper(row.PublicKey) != key {
		return Detail{}, ErrUnavailable
	}
	d := Detail{
		FirstSeen: stamp(row.FirstSeen, now), LastSeen: stamp(row.LastSeen, now),
		LastAdvert: stamp(row.LastAdvertAt, now), ClockCheck: stamp(row.ClockCheckedAt, now),
		Paths: row.SupportsMultibytePaths, Traces: row.SupportsMultibyteTraces, Stale: row.Stale,
	}
	if d.LastSeen > 0 && d.FirstSeen > d.LastSeen {
		d.FirstSeen = 0
	}
	if v := row.ClockDriftSeconds; v != nil && d.ClockCheck != 0 && *v >= -31536000 && *v <= 31536000 {
		d.ClockDrift = v
	}
	if version.MatchString(row.MinFirmwareVersion) {
		d.Minimum = row.MinFirmwareVersion
	}
	regions := map[string]bool{}
	for _, r := range row.IATAs {
		if code.MatchString(r.IATA) && !regions[r.IATA] && len(regions) < 16 {
			regions[r.IATA] = true
			d.IATAs = append(d.IATAs, r.IATA)
		}
	}
	// Each row can be from a different receiver region. Keep just the latest
	// record per peer. Summing rows would double-count shared observations.
	peers := make(map[string]Neighbor)
	for _, p := range row.Neighbors {
		k := strings.ToUpper(p.PublicKey)
		if !scopes.FullKey(k) || k == key || p.ObservationCount < 1 || p.ObservationCount > 1e12 ||
			stamp(p.LastSeen, now) <= peers[k].LastSeen {
			continue
		}
		peers[k] = Neighbor{k, p.ObservationCount, p.LastSeen, bounded(p.SNR, -60, 60)}
	}
	for _, p := range peers {
		d.Neighbors = append(d.Neighbors, p)
	}
	sort.Slice(d.Neighbors, func(i, j int) bool {
		a, b := d.Neighbors[i], d.Neighbors[j]
		return a.LastSeen > b.LastSeen || a.LastSeen == b.LastSeen && a.Key < b.Key
	})
	if len(d.Neighbors) > 128 {
		d.Neighbors = slices.Clone(d.Neighbors[:128])
	}
	d.MeshMapper = importedSite(row.MeshMapper, now)
	return d, nil
}

// Do not turn a missing percentile into a measured zero.
func (r *Range) UnmarshalJSON(raw []byte) error {
	var fields struct {
		N, Newest           int64
		P50KM, P95KM, MaxKM *float64
	}
	if err := json.Unmarshal(raw, &fields); err != nil || fields.P50KM == nil || fields.P95KM == nil || fields.MaxKM == nil {
		*r = Range{}
		return nil
	}
	*r = Range{fields.N, fields.Newest, *fields.P50KM, *fields.P95KM, *fields.MaxKM}
	return nil
}

func importedSite(raw []byte, now time.Time) *Site {
	var m struct {
		IATA      string
		FetchedAt int64
		Carpeater *bool
		Site      struct {
			Power, Hardware, Antenna, PowerSource string
			HeightM, HeightASLM                   *float64
		}
		Range struct{ Disc, FirstHop *Range }
		Scopes []struct{ Scope string }
	}
	if len(raw) == 0 || json.Unmarshal(raw, &m) != nil {
		return nil
	}
	s := Site{IATA: m.IATA, FetchedAt: m.FetchedAt, Carpeater: m.Carpeater, Hardware: m.Site.Hardware,
		Antenna: m.Site.Antenna, Power: m.Site.Power, PowerSource: m.Site.PowerSource,
		HeightM: m.Site.HeightM, HeightASLM: m.Site.HeightASLM, Discovery: m.Range.Disc, FirstHop: m.Range.FirstHop}
	for _, entry := range m.Scopes {
		s.Scopes = append(s.Scopes, entry.Scope)
	}
	return CleanSite(s, now)
}
