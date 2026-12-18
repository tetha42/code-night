//go:build contract

package contract_test

import (
	"io"
	"net"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestErrorBodyContract(t *testing.T) {
	cases := []struct {
		name, method, path string
		status             int
	}{
		{"400 bad query", "GET", "/api/yollar?durum=karli", 400},
		{"400 missing hour", "GET", "/api/risk", 400},
		{"404 unknown road", "GET", "/api/yollar/Y999", 404},
		{"404 unknown api path", "GET", "/api/olmayan", 404},
		{"404 bare /api", "GET", "/api", 404},
		{"405 DELETE road", "DELETE", "/api/yollar/Y01", 405},
		{"405 POST settlements", "POST", "/api/yerlesimler", 405},
		{"405 GET on PATCH-only", "GET", "/api/yollar/Y01/durum", 405},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := send(t, c.method, c.path)
			wantError(t, r, c.status)
			if ct := r.Header.Get("Content-Type"); !strings.Contains(ct, "application/json") {
				t.Fatalf("content-type = %q", ct)
			}
			if r.Header.Get("Access-Control-Allow-Origin") != "*" {
				t.Fatalf("error answers must carry CORS headers")
			}
			if c.status == 405 && r.Header.Get("Allow") == "" {
				t.Fatalf("405 without Allow header")
			}
		})
	}
	t.Run("Allow lists real methods", func(t *testing.T) {
		if allow := send(t, "DELETE", "/api/yollar/Y01").Header.Get("Allow"); !strings.Contains(allow, "GET") {
			t.Fatalf("Allow = %q", allow)
		}
		if allow := get(t, "/api/yollar/Y01/durum").Header.Get("Allow"); !strings.Contains(allow, "PATCH") || !strings.Contains(allow, "PUT") {
			t.Fatalf("Allow = %q", allow)
		}
	})
}

func TestCORSPreflight(t *testing.T) {
	r := send(t, "OPTIONS", "/api/yollar/Y01/durum")
	wantStatus(t, r, 204)
	if r.Header.Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("missing allow-origin")
	}
	if !strings.Contains(r.Header.Get("Access-Control-Allow-Methods"), "PATCH") {
		t.Fatalf("allow-methods = %q", r.Header.Get("Access-Control-Allow-Methods"))
	}
}

func TestTrailingSlashIsTolerated(t *testing.T) {
	for _, p := range []string{"/api/yollar", "/api/yerlesimler", "/api/health", "/api/yollar/Y01", "/api/graf", "/api/meta"} {
		plain, slash := get(t, p), get(t, p+"/")
		wantStatus(t, plain, 200)
		wantStatus(t, slash, 200)
		equalJSONValue(t, slash.JSON(), plain.JSON(), p+"/")
	}
}

func TestStaticPathTraversalBlocked(t *testing.T) {
	host := strings.TrimPrefix(strings.TrimPrefix(baseURL, "http://"), "https://")
	conn, err := net.DialTimeout("tcp", host, 3*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(5 * time.Second))
	io.WriteString(conn, "GET /%2e%2e/%2e%2e/package.json HTTP/1.0\r\nHost: x\r\n\r\n")
	head := make([]byte, 64)
	n, _ := conn.Read(head)
	if strings.HasPrefix(string(head[:n]), "HTTP/1.0 200") || strings.HasPrefix(string(head[:n]), "HTTP/1.1 200") {
		t.Fatalf("path traversal answered 200: %q", head[:n])
	}
}

func TestRootIsHTMLOrNotFoundNeverServerError(t *testing.T) {
	r := get(t, "/")
	if r.Status != 200 && r.Status != 404 {
		t.Fatalf("GET / = %d", r.Status)
	}
	if r.Status == 200 && !strings.Contains(r.Header.Get("Content-Type"), "text/html") {
		t.Fatalf("content-type = %q", r.Header.Get("Content-Type"))
	}
}

func TestFrontendIndexServed(t *testing.T) {
	r := get(t, "/index.html")
	if r.Status == 404 {
		t.Skip("frontend not served by this core instance")
	}
	wantStatus(t, r, 200)
	if !strings.Contains(r.Header.Get("Content-Type"), "text/html") || !strings.Contains(strings.ToLower(r.Text()), "<html") {
		t.Fatalf("index.html is not HTML: %q", r.Header.Get("Content-Type"))
	}
}

func TestPWAManifestServed(t *testing.T) {
	r := get(t, "/manifest.webmanifest")
	if r.Status == 404 {
		t.Skip("manifest.webmanifest not served")
	}
	wantStatus(t, r, 200)
	if ct := r.Header.Get("Content-Type"); !strings.Contains(ct, "manifest") && !strings.Contains(ct, "json") {
		t.Fatalf("content-type = %q", ct)
	}
	m := object(t, r.JSON(), "manifest")
	for _, k := range []string{"name", "start_url", "icons"} {
		if _, ok := m[k]; !ok {
			t.Fatalf("manifest lacks %q", k)
		}
	}
}

func TestServiceWorkerServed(t *testing.T) {
	r := get(t, "/sw.js")
	if r.Status == 404 {
		t.Skip("sw.js not served")
	}
	wantStatus(t, r, 200)
	if ct := r.Header.Get("Content-Type"); !strings.Contains(ct, "javascript") {
		t.Fatalf("content-type = %q", ct)
	}
	if len(r.Body) == 0 {
		t.Fatalf("empty service worker")
	}
}

// assetListing extracts object keys from the /api/varliklar answer, which may
// be an array of strings, an array of objects, or an object wrapping one.
func assetListing(t testing.TB, v any) []string {
	t.Helper()
	var items []any
	switch x := v.(type) {
	case []any:
		items = x
	case map[string]any:
		for _, name := range []string{"varliklar", "assets", "items", "nesneler", "objects"} {
			if a, ok := x[name].([]any); ok {
				items = a
			}
		}
	}
	keys := []string{}
	for _, it := range items {
		switch e := it.(type) {
		case string:
			keys = append(keys, e)
		case map[string]any:
			for _, name := range []string{"anahtar", "key", "ad", "yol", "path", "name"} {
				if s, ok := e[name].(string); ok {
					keys = append(keys, s)
					break
				}
			}
		}
	}
	return keys
}

func TestAssetsListAndGetWithETag(t *testing.T) {
	list := get(t, "/api/varliklar")
	if list.Status == 404 {
		t.Skip("/api/varliklar not implemented by this core")
	}
	wantStatus(t, list, 200)
	keys := assetListing(t, list.JSON())
	for _, want := range []string{"seed/yerlesimler.json", "seed/yollar.json", "seed/hava.json", "seed/S1_kapatma_listesi.json"} {
		if indexOf(keys, want) < 0 {
			t.Fatalf("asset list lacks %q (got %v)", want, keys)
		}
	}
	const key = "/api/varliklar/seed/yollar.json"
	r := get(t, key)
	wantStatus(t, r, 200)
	etag := r.Header.Get("ETag")
	if etag == "" || r.Header.Get("Cache-Control") == "" {
		t.Fatalf("ETag=%q Cache-Control=%q", etag, r.Header.Get("Cache-Control"))
	}
	if n := len(list0(t, r.JSON())); n != 30 {
		t.Fatalf("seed/yollar.json has %d roads", n)
	}
	cached := get(t, key, withHeader("If-None-Match", etag))
	wantStatus(t, cached, 304)
	if len(cached.Body) != 0 {
		t.Fatalf("304 must have an empty body")
	}
	stale := get(t, key, withHeader("If-None-Match", `"başka"`))
	wantStatus(t, stale, 200)
	wantError(t, get(t, "/api/varliklar/seed/yok.json"), 404)
	traversal := get(t, "/api/varliklar/"+url.PathEscape("../etc/passwd"))
	if traversal.Status == 200 {
		t.Fatalf("asset path traversal answered 200")
	}
}

func list0(t testing.TB, v any) []any {
	t.Helper()
	a, ok := v.([]any)
	if !ok {
		t.Fatalf("not an array: %v", v)
	}
	return a
}
