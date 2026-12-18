package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/n30nex/cartolite-server/backend/internal/engine"
	"github.com/n30nex/cartolite-server/backend/internal/repeater"
)

type inspectorProvider struct {
	calls int
	err   error
}

func (p *inspectorProvider) Lookup(_ context.Context, key string) (repeater.Detail, error) {
	p.calls++
	return repeater.Detail{
		Minimum:   "1.14.0+",
		Neighbors: []repeater.Neighbor{{Key: key}, {Key: strings.Repeat("CE", 32)}},
	}, p.err
}

func TestRepeaterEndpointUsesLocalIDsAndRedactsUpstream(t *testing.T) {
	checkpoint := filepath.Join(t.TempDir(), "state-v1.json")
	key := strings.Repeat("AB", 32)
	synthetic := fmt.Sprintf(`{"schemaVersion":1,"nodes":[{"region":"AAA","key":%q,"label":"Relay",
		"role":"repeater","hasCoords":true,"lat":41.5,"lng":-72.1,"lastSeen":%d}],"routes":[]}`, key, time.Now().UnixMilli())
	if err := os.WriteFile(checkpoint, []byte(synthetic), 0600); err != nil {
		t.Fatal(err)
	}
	state, err := engine.New(engine.Options{Checkpoint: checkpoint, QueueSize: 64})
	if err != nil {
		t.Fatal(err)
	}
	var snapshot engine.StateV2
	if json.Unmarshal(state.StateJSON(), &snapshot) != nil || len(snapshot.Nodes) != 1 {
		t.Fatal("synthetic station not restored")
	}
	id := snapshot.Nodes[0].ID
	server := &Server{engine: state}
	server.SetBeacon("http://localhost")
	if server.directory != nil {
		t.Fatal("invalid directory enabled")
	}
	handler := server.Handler()
	request := func(method, tail, origin, site string, want int) string {
		t.Helper()
		r := httptest.NewRequest(method, "https://map.example/api/repeaters/"+tail, nil)
		r.Header.Set("Origin", origin)
		r.Header.Set("Sec-Fetch-Site", site)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if w.Code != want || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("unexpected response %d, want %d and no-store", w.Code, want)
		}
		reply := w.Body.String()
		for _, blocked := range []string{key, strings.Repeat("CE", 32), "publicKey", "internal-provider-error", "observerKey", "metadata"} {
			if strings.Contains(reply, blocked) {
				t.Fatal("inspector leaked private response fields")
			}
		}
		return reply
	}
	if body := request("GET", id, "", "", http.StatusOK); !strings.Contains(body, `"status":"local"`) {
		t.Fatal("disabled provider should still return local information")
	}
	server.SetMeshMapper(nil)
	if server.mapper != nil || server.lookups != nil {
		t.Fatal("disabled provider allocated lookup slots")
	}
	client, err := repeater.NewMeshMapper("AAA", "synthetic-credential")
	if err != nil {
		t.Fatal(err)
	}
	server.SetMeshMapper(client)
	if server.mapper == nil || cap(server.lookups) != 12 {
		t.Fatal("regional-only inspection bypassed concurrency limit")
	}
	for i := 0; i < cap(server.lookups); i++ {
		server.lookups <- struct{}{}
	}
	request("GET", id, "", "", http.StatusServiceUnavailable)
	server.mapper = nil
	provider := &inspectorProvider{}
	server.directory = provider
	server.lookups = make(chan struct{}, 1)
	request("GET", key, "", "", http.StatusNotFound)
	request("GET", "n-"+strings.Repeat("0", 24), "", "", http.StatusNotFound)
	request("GET", id+"?q=value", "", "", http.StatusNotFound)
	request("HEAD", id, "", "", http.StatusNotFound)
	request("GET", id, "https://different.example", "", http.StatusForbidden)
	request("GET", id, "", "cross-site", http.StatusForbidden)
	server.lookups <- struct{}{}
	request("GET", id, "", "", http.StatusServiceUnavailable)
	<-server.lookups
	if provider.calls != 0 {
		t.Fatal("invalid or excess request reached provider")
	}
	var info engine.RepeaterInfo
	body := request("GET", id, "https://map.example", "same-origin", http.StatusOK)
	if json.Unmarshal([]byte(body), &info) != nil || info.ID != id || info.Status != "matched" ||
		info.Beacon == nil || info.Beacon.Minimum != "1.14.0+" || len(info.Peers) != 0 {
		t.Fatal("inspector returned unexpected metadata")
	}
	provider.err = errors.New("internal-provider-error")
	body = request("GET", id, "", "", http.StatusOK)
	if provider.calls != 2 || !strings.Contains(body, `"status":"unavailable"`) || strings.Contains(body, `"beacon"`) {
		t.Fatal("upstream failure should degrade to local detail")
	}
}
