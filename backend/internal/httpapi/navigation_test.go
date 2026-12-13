package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestRetiredBookmarksReachMapInOneHop(t *testing.T) {
	server := &Server{static: fstest.MapFS{"index.html": {Data: []byte("<title>Map</title>")}}}
	handler := server.Handler()
	for _, view := range []string{"chronoscope", "firehose", "pachinko"} {
		for _, method := range []string{http.MethodGet, http.MethodHead} {
			for _, suffix := range []string{"", "/", "/index.html"} {
				for query, want := range map[string]string{
					"":                                    "/",
					"?experiment=mesh-loom&node=visual-a": "/?node=visual-a",
					"?node=abc&node=xyz":                  "/",
					"?node=%2F%2Fother.example":           "/",
					"?node=" + strings.Repeat("a", 64):    "/",
				} {
					from := "/" + view + suffix + query
					response := httptest.NewRecorder()
					handler.ServeHTTP(response, httptest.NewRequest(method, from, nil))
					if response.Code != http.StatusPermanentRedirect || response.Header().Get("Location") != want || response.Header().Get("Cache-Control") != "no-store" {
						t.Fatalf("%s %s: %d %q", method, from, response.Code, response.Header().Get("Location"))
					}
					if method == http.MethodHead && response.Body.Len() != 0 {
						t.Fatal("HEAD returned a body")
					}
					landing := httptest.NewRecorder()
					handler.ServeHTTP(landing, httptest.NewRequest(method, want, nil))
					if landing.Code != http.StatusOK || method == http.MethodGet && !strings.Contains(landing.Body.String(), "<title>Map</title>") {
						t.Fatalf("unexpected landing for %s %s: %d", method, from, landing.Code)
					}
				}
			}
		}
		for _, path := range []string{"/" + view + "/unknown", "/" + view + "-other/", "/assets/" + view + ".js"} {
			response := httptest.NewRecorder()
			handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
			if response.Code != http.StatusNotFound {
				t.Fatalf("unexpected response for %s: %d", path, response.Code)
			}
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/"+view+"/", nil))
		if response.Code != http.StatusMethodNotAllowed {
			t.Fatalf("POST /%s/ returned %d", view, response.Code)
		}
	}
}

func TestViewDocumentsAndWorkersRetainStrictScriptPolicy(t *testing.T) {
	server := &Server{static: fstest.MapFS{
		"index.html":                 {Data: []byte("<title>Map</title>")},
		"netgraph/index.html":        {Data: []byte("<title>Netgraph</title>")},
		"terminal/index.html":        {Data: []byte("<title>Terminal</title>")},
		"assets/worker-synthetic.js": {Data: []byte("/* synthetic worker */")},
		"assets/shared-synthetic.js": {Data: []byte("/* shared module */")},
	}}
	server.extraPages = []string{"terminal"}
	handler := server.Handler()
	for _, target := range []string{"/", "/netgraph/", "/terminal/", "/assets/worker-synthetic.js", "/assets/shared-synthetic.js"} {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, target, nil))
		csp := response.Header().Get("Content-Security-Policy")
		if response.Code != http.StatusOK || !strings.Contains(csp, "default-src 'self';") || strings.Contains(csp, "'unsafe-eval'") || strings.Contains(csp, "script-src 'unsafe-inline'") || strings.Contains(csp, "'wasm-unsafe-eval'") {
			t.Fatalf("unexpected response or unsafe script policy for %s", target)
		}
	}
}
