package engine

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/n30nex/cartolite-server/backend/internal/repeater"
)

type directoryStub func(string) (repeater.Detail, error)

func (f directoryStub) Lookup(_ context.Context, key string) (repeater.Detail, error) {
	return f(key)
}

func TestRepeaterInfoRequiresVisibleRepeater(t *testing.T) {
	e := newTestEngine(t)
	now := time.Now()
	for _, tc := range []struct {
		key, role string
		placed    bool
	}{
		{strings.Repeat("A1", 32), "repeater", false},
		{strings.Repeat("A2", 32), "room_server", true},
		{strings.Repeat("A3", 32), "companion", true},
		{strings.Repeat("A4", 32), "sensor", true},
	} {
		n, _ := e.upsertNode("AAA", tc.key, "Station", tc.role, false, 41, -72, tc.placed, now.UnixMilli())
		e.updateSnapshot(now)
		if _, ok := e.RepeaterInfo(t.Context(), nodePublicID(n), directoryStub(func(string) (repeater.Detail, error) {
			t.Fatal("ineligible node reached directory")
			return repeater.Detail{}, nil
		}), nil); ok {
			t.Fatal("ineligible node accepted")
		}
	}
	short, _ := e.upsertNode("AAA", "12345678", "Legacy", "repeater", false, 41, -72, true, now.UnixMilli())
	e.updateSnapshot(now)
	info, ok := e.RepeaterInfo(t.Context(), nodePublicID(short), directoryStub(func(string) (repeater.Detail, error) {
		t.Fatal("partial identity reached directory")
		return repeater.Detail{}, nil
	}), nil)
	if !ok || info.Status != "local" || info.Beacon != nil {
		t.Fatal("a legacy positioned repeater should have only local detail")
	}
}

func TestRepeaterInfoRechecksRoleAfterLookup(t *testing.T) {
	e := newTestEngine(t)
	now := time.Now()
	key := strings.Repeat("DA", 32)
	n, _ := e.upsertNode("AAA", key, "Relay", "repeater", false, 41, -72, true, now.Add(-time.Second).UnixMilli())
	e.updateSnapshot(now)
	queried := false
	_, ok := e.RepeaterInfo(t.Context(), nodePublicID(n), directoryStub(func(string) (repeater.Detail, error) {
		queried = true
		// While awaiting the response a newer regional alias becomes public.
		e.upsertNode("BBB", key, "Portable", "companion", false, 41.1, -72.1, true, now.UnixMilli())
		e.updateSnapshot(now)
		return repeater.Detail{Minimum: "1.14.0+"}, nil
	}), nil)
	if !queried || ok {
		t.Fatal("out-of-date lookup attached to the new representative")
	}
}

func TestDirectoryObservationsAreSeparateFromTraffic(t *testing.T) {
	e := newTestEngine(t)
	now := time.Now()
	at := now.UnixMilli()
	key := strings.Repeat("AA", 32)
	known, hidden, foreign := strings.Repeat("BB", 32), strings.Repeat("CC", 32), strings.Repeat("DD", 32)
	n, _ := e.upsertNode("AAA", key, "Relay", "repeater", false, 41, -72, true, at)
	peer, _ := e.upsertNode("AAA", known, "Peer", "repeater", false, 41.1, -72.1, true, at)
	e.upsertNode("AAA", hidden, "Unplaced", "repeater", false, 0, 0, false, at)
	if !e.scopes.Observe(key, "#aaa", at, true) {
		t.Fatal("failed to establish local scope evidence")
	}
	e.updateSnapshot(now)
	e.updateScopeSnapshot(now)
	seq, state, evidence := e.Sequence(), string(e.StateJSON()), string(e.ScopesJSON())
	id := nodePublicID(n)
	info, ok := e.RepeaterInfo(t.Context(), id, directoryStub(func(k string) (repeater.Detail, error) {
		if k != key {
			t.Fatal("wrong station queried")
		}
		return repeater.Detail{
			MeshMapper: &repeater.Site{IATA: "AAA", FetchedAt: at, Hardware: "Example"},
			Neighbors: []repeater.Neighbor{
				{Key: key}, {Key: hidden}, {Key: foreign}, {Key: known[:8]},
				{Key: known, Observations: 23, LastSeen: at},
			},
		}, nil
	}), nil)
	if !ok || info.ID != id || info.Status != "matched" || info.Scopes == nil || len(info.Scopes.Scopes) != 1 ||
		info.Scopes.Scopes[0].Name != "#aaa" || info.Site == nil || info.SiteSource != "beacon" ||
		len(info.Peers) != 1 || info.Peers[0].ID != nodePublicID(peer) || info.Peers[0].Observations != 23 {
		t.Fatal("directory observations mismatched local map or scope evidence")
	}
	data, err := json.Marshal(info)
	if err != nil {
		t.Fatal(err)
	}
	for _, forbidden := range []string{key, known, hidden, foreign, "publicKey", "routeId", "payload", "neighbors"} {
		if strings.Contains(string(data), forbidden) {
			t.Fatal("response contained a private identifier or inferred route")
		}
	}
	if len(e.routes) != 0 || e.Sequence() != seq || string(e.StateJSON()) != state || string(e.ScopesJSON()) != evidence {
		t.Fatal("directory changed live topology, scope evidence or event sequence")
	}
	for err, expected := range map[error]string{repeater.ErrUnavailable: "unavailable", repeater.ErrNotFound: "unmatched"} {
		data, found := e.RepeaterInfo(t.Context(), id, directoryStub(func(string) (repeater.Detail, error) {
			return repeater.Detail{Minimum: "1.14.0+"}, err
		}), nil)
		if !found || data.Status != expected || data.Scopes == nil || data.Beacon != nil || len(data.Peers) != 0 {
			t.Fatal("directory miss should preserve local data only")
		}
	}
}

type siteStub func(context.Context, string) (*repeater.Site, error)

func (f siteStub) Lookup(ctx context.Context, key string) (*repeater.Site, error) {
	return f(ctx, key)
}

func TestRegionalLookupIsIndependentAndDoesNotChangeTraffic(t *testing.T) {
	e := newTestEngine(t)
	now := time.Now()
	key := strings.Repeat("BA", 32)
	n, _ := e.upsertNode("AAA", key, "Relay", "repeater", false, 41, -72, true, now.UnixMilli())
	e.updateSnapshot(now)
	id := nodePublicID(n)
	seq, state, scopes := e.Sequence(), string(e.StateJSON()), string(e.ScopesJSON())
	direct := &repeater.Site{IATA: "AAA", FetchedAt: now.UnixMilli(), Hardware: "Example"}
	via := &repeater.Site{IATA: "AAA", FetchedAt: now.Add(-time.Hour).UnixMilli()}
	lookup := siteStub(func(_ context.Context, got string) (*repeater.Site, error) {
		if got != key {
			t.Error("wrong identity")
		}
		return direct, nil
	})
	info, ok := e.RepeaterInfo(t.Context(), id, nil, lookup)
	if !ok || info.Status != "local" || info.MeshMapperStatus != "matched" || info.SiteSource != "meshmapper" || info.Site != direct || info.Beacon != nil {
		t.Fatal("regional site did not load independently")
	}
	beacon := directoryStub(func(string) (repeater.Detail, error) {
		return repeater.Detail{MeshMapper: via}, nil
	})
	for err, status := range map[error]string{repeater.ErrUnavailable: "unavailable", repeater.ErrNotFound: "unmatched"} {
		info, ok = e.RepeaterInfo(t.Context(), id, beacon, siteStub(func(context.Context, string) (*repeater.Site, error) {
			return nil, err
		}))
		if !ok || info.MeshMapperStatus != status || info.SiteSource != "beacon" || info.Status != "matched" || info.Site != via {
			t.Fatal("no fallback to available imported record")
		}
	}
	// Both calls must start before either returns.
	started := make(chan struct{})
	release := make(chan struct{})
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	info, ok = e.RepeaterInfo(ctx, id, directoryStub(func(string) (repeater.Detail, error) {
		select {
		case <-started:
		case <-ctx.Done():
			t.Error("regional lookup waited for Beacon")
		}
		close(release)
		return repeater.Detail{MeshMapper: via}, nil
	}), siteStub(func(ctx context.Context, key string) (*repeater.Site, error) {
		close(started)
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-release:
			return direct, nil
		}
	}))
	if !ok || info.Status != "matched" || info.Site != direct || info.SiteSource != "meshmapper" {
		t.Fatal("fresher regional record lost")
	}
	if len(e.routes) != 0 || e.Sequence() != seq || string(e.StateJSON()) != state || string(e.ScopesJSON()) != scopes {
		t.Fatal("regional lookup changed traffic or scopes")
	}
}

func TestRegionalLookupRechecksVisibility(t *testing.T) {
	e := newTestEngine(t)
	now := time.Now()
	n, _ := e.upsertNode("AAA", strings.Repeat("CA", 32), "Relay", "repeater", false, 41, -72, true, now.Add(-time.Second).UnixMilli())
	e.updateSnapshot(now)
	_, ok := e.RepeaterInfo(t.Context(), nodePublicID(n), nil, siteStub(func(_ context.Context, key string) (*repeater.Site, error) {
		e.upsertNode("BBB", key, "Portable", "companion", false, 41.1, -72.1, true, now.UnixMilli())
		e.updateSnapshot(now)
		return &repeater.Site{IATA: "AAA", FetchedAt: now.UnixMilli()}, nil
	}))
	if ok {
		t.Fatal("site attached to a changed representative")
	}
}
