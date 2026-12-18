package engine

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/n30nex/cartolite-server/backend/internal/repeater"
	"github.com/n30nex/cartolite-server/backend/internal/scopes"
)

// Immutable view of public representatives. No HTTP goroutine reads the
// mutable ingest maps, and a slow lookup never holds up packet processing.
type station struct {
	key      string
	repeater bool
	site     *repeater.Site
}

type stationIndex struct {
	nodes map[string]station
	scope map[string]*scopes.Node
}

func (e *Engine) indexStations(at int64, update ...[]scopes.Node) {
	index := &stationIndex{nodes: make(map[string]station, len(e.nodeIDs))}
	if len(update) > 0 {
		index.scope = make(map[string]*scopes.Node, len(update[0]))
		for i := range update[0] {
			n := &update[0][i]
			index.scope[n.ID] = n
		}
	} else if last := e.repeaterIndex.Load(); last != nil {
		index.scope = last.scope
	}
	for id, n := range e.nodeIDs {
		if !n.HasCoords {
			continue
		}
		item := station{key: n.Key, repeater: n.Role == "repeater"}
		index.nodes[id] = item
	}
	e.repeaterIndex.Store(index)
	e.stationsChanged = false
}

type Directory interface {
	Lookup(context.Context, string) (repeater.Detail, error)
}

type SiteDirectory interface {
	Lookup(context.Context, string) (*repeater.Site, error)
}

type ReportedPeer struct {
	ID string `json:"id"`
	repeater.Neighbor
}

type RepeaterInfo struct {
	MeshMapperStatus string           `json:"meshMapperStatus,omitempty"`
	ID               string           `json:"id"`
	Status           string           `json:"status"`
	Scopes           *scopes.Node     `json:"scopes,omitempty"`
	Beacon           *repeater.Detail `json:"beacon,omitempty"`
	Peers            []ReportedPeer   `json:"peers,omitempty"`
	Site             *repeater.Site   `json:"site,omitempty"`
	SiteSource       string           `json:"siteSource,omitempty"`
}

// Only a current, displayed repeater may be looked up. Directory observations
// never enter the traffic graph, scopes, checkpoint, event stream or audio.
func (e *Engine) RepeaterInfo(ctx context.Context, id string, directory Directory, mapper SiteDirectory) (RepeaterInfo, bool) {
	index := e.repeaterIndex.Load()
	if index == nil || !index.nodes[id].repeater {
		return RepeaterInfo{}, false
	}
	key := index.nodes[id].key
	out := RepeaterInfo{ID: id, Status: "local"}
	var detail repeater.Detail
	eligible := scopes.FullKey(key) && opaqueID("n", key) == id
	var direct *repeater.Site
	var siteErr error
	var wait sync.WaitGroup
	if eligible && mapper != nil {
		// Run alongside Beacon so one slow directory cannot use up the
		// other's deadline. Both clients enforce an eight-second limit.
		wait.Go(func() { direct, siteErr = mapper.Lookup(ctx, key) })
	}
	if eligible && directory != nil {
		var err error
		detail, err = directory.Lookup(ctx, key)
		switch {
		case errors.Is(err, repeater.ErrNotFound):
			out.Status = "unmatched"
		case err != nil:
			out.Status = "unavailable"
		default:
			out.Status = "matched"
			out.Beacon = &detail
		}
	}
	wait.Wait()
	index = e.repeaterIndex.Load()
	current := index.nodes[id]
	if current.key != key || !current.repeater {
		return RepeaterInfo{}, false
	}
	out.Scopes = index.scope[id]
	now := time.Now()
	if current.site != nil && current.site.FetchedAt > now.Add(-72*time.Hour).UnixMilli() {
		out.Site, out.SiteSource = current.site, "meshmapper"
	}
	if eligible && mapper != nil {
		switch {
		case errors.Is(siteErr, repeater.ErrNotFound):
			out.MeshMapperStatus = "unmatched"
		case siteErr != nil || direct == nil || direct.FetchedAt <= now.Add(-72*time.Hour).UnixMilli() || direct.FetchedAt > now.UnixMilli():
			out.MeshMapperStatus = "unavailable"
		default:
			out.MeshMapperStatus = "matched"
			out.Site, out.SiteSource = direct, "meshmapper"
		}
	}
	if out.Beacon != nil {
		if s := detail.MeshMapper; s != nil && s.FetchedAt > now.Add(-72*time.Hour).UnixMilli() && (out.Site == nil || s.FetchedAt > out.Site.FetchedAt) {
			out.Site, out.SiteSource = s, "beacon"
		}
		for _, row := range detail.Neighbors {
			if !scopes.FullKey(row.Key) || row.Key == key {
				continue
			}
			peerID := opaqueID("n", row.Key)
			if index.nodes[peerID].key == row.Key {
				out.Peers = append(out.Peers, ReportedPeer{peerID, row})
			}
		}
	}
	return out, true
}
