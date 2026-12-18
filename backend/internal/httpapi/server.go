package httpapi

import (
	"bytes"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/n30nex/cartolite-server/backend/internal/engine"
	"github.com/n30nex/cartolite-server/backend/internal/repeater"
)

// Docker copies web/dist into this directory before the Go build.
//
//go:embed static/*
var embeddedStatic embed.FS

// Only intentionally browser-visible map settings belong in this response.
type PublicBasemapConfig struct {
	Provider        string `json:"provider"`
	CartoBrowserKey string `json:"cartoBrowserKey,omitempty"`
}

type Server struct {
	directory  engine.Directory
	mapper     engine.SiteDirectory
	lookups    chan struct{}
	engine     *engine.Engine
	hub        *Hub
	mqttReady  func() bool
	static     fs.FS
	version    string
	gitSHA     string
	basemap    PublicBasemapConfig
	extraPages []string
	pageAttrs  string
}

func New(engineState *engine.Engine, hub *Hub, mqttReady func() bool, version, gitSHA string, basemap PublicBasemapConfig, extraPages []string) (*Server, error) {
	for _, page := range extraPages {
		if page != "terminal" {
			return nil, fmt.Errorf("unsupported optional page")
		}
	}
	if basemap.Provider == "" {
		basemap.Provider = "openfreemap"
	}
	if basemap.Provider != "openfreemap" && basemap.Provider != "carto" {
		return nil, fmt.Errorf("unsupported basemap provider")
	}
	if basemap.Provider == "openfreemap" {
		basemap.CartoBrowserKey = ""
	}
	assets, err := fs.Sub(embeddedStatic, "static")
	if err != nil {
		return nil, fmt.Errorf("open embedded frontend: %w", err)
	}
	if _, err := fs.Stat(assets, "index.html"); err != nil {
		return nil, fmt.Errorf("embedded frontend has no index.html: %w", err)
	}
	return &Server{engine: engineState, hub: hub, mqttReady: mqttReady, static: assets, version: version, gitSHA: gitSHA, basemap: basemap, extraPages: append([]string(nil), extraPages...)}, nil
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.health)
	mux.HandleFunc("GET /readyz", s.ready)
	mux.HandleFunc("GET /api/state", s.state)
	mux.HandleFunc("GET /api/scopes", s.scopes)
	mux.HandleFunc("GET /api/repeaters/{id}", s.repeaterInfo)
	mux.HandleFunc("GET /api/events", s.events)
	mux.HandleFunc("GET /api/config", s.publicConfig)
	mux.HandleFunc("/", s.frontend)
	return securityHeaders(mux)
}

// SetPresentation runs once at startup, before serving requests.
func (s *Server) SetPresentation(name, home string) {
	s.pageAttrs = ""
	if name != "" {
		s.pageAttrs += ` data-instance-name="` + html.EscapeString(name) + `"`
	}
	if home != "" {
		s.pageAttrs += ` data-map-home="` + html.EscapeString(home) + `"`
	}
}

func (s *Server) publicConfig(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, struct {
		SchemaVersion int                 `json:"schemaVersion"`
		Basemap       PublicBasemapConfig `json:"basemap"`
		Pages         []string            `json:"pages"`
	}{SchemaVersion: 1, Basemap: s.basemap, Pages: append([]string{"map", "netgraph"}, s.extraPages...)})
}

func (s *Server) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "version": s.version, "gitSha": s.gitSHA, "bootId": s.engine.BootID()})
}

func (s *Server) ready(w http.ResponseWriter, _ *http.Request) {
	mqttOK := s.mqttReady != nil && s.mqttReady()
	checkpointOK := s.engine.CheckpointHealthy()
	noDrops := s.engine.Dropped() == 0
	queueOK := s.engine.QueueHealthy()
	status := http.StatusOK
	if !mqttOK || !checkpointOK || !noDrops || !queueOK {
		status = http.StatusServiceUnavailable
	}
	writeJSON(w, status, map[string]any{
		"ready":        status == http.StatusOK,
		"mqtt":         mqttOK,
		"checkpoint":   checkpointOK,
		"dropped":      s.engine.Dropped(),
		"queueDepth":   s.engine.QueueDepth(),
		"queueHealthy": queueOK,
	})
}

func (s *Server) state(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = s.engine.WriteStateJSON(w)
}

// SetBeacon is called only at startup. No provider settings are sent to the UI.
func (s *Server) SetBeacon(origin string) {
	if client := repeater.New(origin); client != nil {
		s.directory = client
		if s.lookups == nil {
			s.lookups = make(chan struct{}, 12)
		}
	}
}

// SetMeshMapper shares the lookup limit with Beacon, even in direct-only mode.
func (s *Server) SetMeshMapper(client *repeater.MeshMapper) {
	if client != nil {
		s.mapper = client
		if s.lookups == nil {
			s.lookups = make(chan struct{}, 12)
		}
	}
}

var repeaterID = regexp.MustCompile(`^n-[0-9a-f]{24}$`)

func (s *Server) repeaterInfo(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	id := r.PathValue("id")
	if !sameOrigin(r) || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}
	if !repeaterID.MatchString(id) || r.URL.RawQuery != "" || r.Method != http.MethodGet {
		http.NotFound(w, r)
		return
	}
	if s.lookups != nil {
		select {
		case s.lookups <- struct{}{}:
			defer func() { <-s.lookups }()
		default:
			w.Header().Set("Retry-After", "10")
			http.Error(w, "busy", http.StatusServiceUnavailable)
			return
		}
	}
	data, ok := s.engine.RepeaterInfo(r.Context(), id, s.directory, s.mapper)
	if !ok {
		http.NotFound(w, r)
		return
	}
	controller := http.NewResponseController(w)
	_ = controller.SetWriteDeadline(time.Now().Add(10 * time.Second))
	defer controller.SetWriteDeadline(time.Time{})
	writeJSON(w, http.StatusOK, data)
}

func (s *Server) scopes(w http.ResponseWriter, _ *http.Request) {
	controller := http.NewResponseController(w)
	_ = controller.SetWriteDeadline(time.Now().Add(10 * time.Second))
	defer controller.SetWriteDeadline(time.Time{})
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_, _ = w.Write(s.engine.ScopesJSON())
}

func (s *Server) events(w http.ResponseWriter, r *http.Request) {
	if !sameOrigin(r) {
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}
	_, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	bootID, after, hasCursor, err := eventCursor(r)
	if err != nil {
		http.Error(w, "invalid event cursor", http.StatusBadRequest)
		return
	}
	subscription := s.hub.Subscribe(bootID, after, hasCursor)
	if !subscription.accepted {
		http.Error(w, "too many event streams", http.StatusServiceUnavailable)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	controller := http.NewResponseController(w)
	if subscription.reset {
		reset, _ := json.Marshal(map[string]any{"seq": subscription.latest, "bootId": s.engine.BootID()})
		_ = writeSSEWithDeadline(w, controller, true, wireEvent{name: "reset", seq: subscription.latest, data: reset})
		return
	}
	defer subscription.cancel()
	hello, _ := json.Marshal(map[string]any{"seq": subscription.latest, "bootId": s.engine.BootID()})
	if !writeSSEWithDeadline(w, controller, false, wireEvent{name: "hello", seq: subscription.latest, data: hello}) {
		return
	}
	// Backlog is already available. Flush it in bounded batches so a large
	// reconnect can catch up without one network flush per missed event.
	const replayBatch = 32
	for len(subscription.replay) > 0 {
		n := min(replayBatch, len(subscription.replay))
		if r.Context().Err() != nil || !writeSSEWithDeadline(w, controller, true, subscription.replay[:n]...) {
			return
		}
		subscription.replay = subscription.replay[n:]
	}
	subscription.replay = nil // Release replay data while this connection stays open.
	keepalive := time.NewTicker(15 * time.Second)
	defer keepalive.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case event, open := <-subscription.events:
			if !open {
				return
			}
			if !writeSSEWithDeadline(w, controller, true, event) {
				return
			}
		case <-keepalive.C:
			_ = controller.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if _, err := fmt.Fprint(w, ": keepalive\n\n"); err != nil {
				return
			}
			if err := controller.Flush(); err != nil {
				return
			}
			_ = controller.SetWriteDeadline(time.Time{})
		}
	}
}

var retiredView = regexp.MustCompile(`^/(chronoscope|firehose|pachinko)(/|/index\.html)?$`)
var bookmarkNode = regexp.MustCompile(`^[A-Za-z0-9_-]{1,32}$`)

func (s *Server) frontend(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/api" || strings.HasPrefix(r.URL.Path, "/ws") || strings.HasPrefix(r.URL.Path, "/healthz/") || strings.HasPrefix(r.URL.Path, "/readyz/") {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if retiredView.MatchString(r.URL.Path) {
		// Retired bookmarks keep one public node selection. Discard scene
		// options and prevent a cached response from outliving a rollback.
		target := "/"
		if nodes := r.URL.Query()["node"]; len(nodes) == 1 && bookmarkNode.MatchString(nodes[0]) {
			target += "?node=" + nodes[0]
		}
		w.Header().Set("Cache-Control", "no-store")
		http.Redirect(w, r, target, http.StatusPermanentRedirect)
		return
	}
	page := strings.Split(strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/"), "/")[0]
	if page == "terminal" {
		enabled := false
		for _, extra := range s.extraPages {
			enabled = enabled || extra == page
		}
		if !enabled {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			w.WriteHeader(http.StatusNotFound)
			if r.Method != http.MethodHead {
				_, _ = fmt.Fprint(w, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page unavailable Â· CartoLite</title><h1>This page is not enabled on this server</h1><p>Choose <a href="/">Map</a> or <a href="/netgraph/">Netgraph</a> to see live activity.</p></html>`)
			}
			return
		}
	}
	if r.URL.Path == "/terminal" || r.URL.Path == "/netgraph" {
		target := r.URL.Path + "/"
		if r.URL.RawQuery != "" {
			target += "?" + r.URL.RawQuery
		}
		http.Redirect(w, r, target, http.StatusPermanentRedirect)
		return
	}
	name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
	if name == "." || name == "" {
		name = "index.html"
	} else if strings.HasSuffix(r.URL.Path, "/") {
		name = path.Join(name, "index.html")
	}
	if path.Ext(name) != ".html" {
		s.staticAsset(w, r, name)
		return
	}
	body, err := fs.ReadFile(s.static, name)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			http.NotFound(w, r)
			return
		}
		http.Error(w, "frontend unavailable", http.StatusInternalServerError)
		return
	}
	if path.Ext(name) == ".html" {
		// Embed the startup choice before the dock mounts, with no extra fetch or flash of disabled links.
		body = bytes.Replace(body, []byte("<html "), []byte(`<html data-extra-pages="`+strings.Join(s.extraPages, ",")+`"`+s.pageAttrs+` `), 1)
		// Public HTML still requires revalidation; intermediaries must not inject scripts.
		w.Header().Set("Cache-Control", "public, no-cache, no-transform")
	} else if strings.HasPrefix(name, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400")
	}
	if contentType := staticContentType(name); contentType != "" {
		w.Header().Set("Content-Type", contentType)
	}
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
}

// Stream large textures, workers and region assets; HEAD never reads their body.
func (s *Server) staticAsset(w http.ResponseWriter, r *http.Request, name string) {
	file, err := s.static.Open(name)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			http.NotFound(w, r)
		} else {
			http.Error(w, "frontend unavailable", http.StatusInternalServerError)
		}
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		http.Error(w, "frontend unavailable", http.StatusInternalServerError)
		return
	}
	if info.IsDir() {
		http.NotFound(w, r)
		return
	}
	if strings.HasPrefix(name, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "public, max-age=3600, stale-while-revalidate=86400")
	}
	if contentType := staticContentType(name); contentType != "" {
		w.Header().Set("Content-Type", contentType)
	}
	w.Header().Set("Content-Length", strconv.FormatInt(info.Size(), 10))
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = io.Copy(w, file)
	}
}

func staticContentType(name string) string {
	switch path.Ext(name) {
	case ".webmanifest":
		return "application/manifest+json"
	case ".geojson":
		return "application/geo+json"
	}
	return mime.TypeByExtension(path.Ext(name))
}

func sameOrigin(r *http.Request) bool {
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin == "" {
		return true
	}
	parsed, err := url.Parse(origin)
	return err == nil && parsed.Host != "" && strings.EqualFold(parsed.Host, r.Host)
}

func eventCursor(r *http.Request) (string, uint64, bool, error) {
	bootID := strings.TrimSpace(r.URL.Query().Get("bootId"))
	after := uint64(0)
	hasCursor := false
	if value := strings.TrimSpace(r.URL.Query().Get("after")); value != "" {
		parsed, err := strconv.ParseUint(value, 10, 64)
		if err != nil {
			return "", 0, false, err
		}
		after, hasCursor = parsed, true
	}
	if value := strings.TrimSpace(r.Header.Get("Last-Event-ID")); value != "" {
		if parsed, err := strconv.ParseUint(value, 10, 64); err == nil && (!hasCursor || parsed > after) {
			after, hasCursor = parsed, true
		}
	}
	return bootID, after, hasCursor, nil
}

func writeSSEWithDeadline(w http.ResponseWriter, controller *http.ResponseController, includeID bool, events ...wireEvent) bool {
	_ = controller.SetWriteDeadline(time.Now().Add(10 * time.Second))
	for _, event := range events {
		if err := writeSSE(w, event, includeID); err != nil {
			return false
		}
	}
	if err := controller.Flush(); err != nil {
		return false
	}
	_ = controller.SetWriteDeadline(time.Time{})
	return true
}

func writeSSE(w http.ResponseWriter, event wireEvent, includeID bool) error {
	if includeID {
		if _, err := fmt.Fprintf(w, "id: %d\n", event.seq); err != nil {
			return err
		}
	}
	_, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event.name, event.data)
	return err
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Strict-Transport-Security", "max-age=31536000")
		w.Header().Set("Permissions-Policy", "accelerometer=(), bluetooth=(), camera=(), geolocation=(), gyroscope=(), microphone=(), payment=(), serial=(), usb=()")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: https://*.basemaps.cartocdn.com; style-src 'self' 'unsafe-inline'; connect-src 'self' https://*.basemaps.cartocdn.com https://elevation-tiles-prod.s3.amazonaws.com https://tiles.openfreemap.org; worker-src 'self' blob:; child-src blob:")
		next.ServeHTTP(w, r)
	})
}
