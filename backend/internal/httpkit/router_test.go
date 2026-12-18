package httpkit

import (
	"compress/gzip"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func testRouter() *Router {
	rt := NewRouter()
	rt.Handle("GET", "/api/yollar", func(c *Ctx) (any, error) { return []string{"a"}, nil })
	rt.Handle("GET", "/api/yollar/{id}", func(c *Ctx) (any, error) { return map[string]string{"id": c.Params["id"]}, nil })
	rt.Handle("PATCH", "/api/yollar/{id}", func(c *Ctx) (any, error) { return "patched", nil })
	rt.Handle("PUT", "/api/yollar/{id}", func(c *Ctx) (any, error) { return "put", nil })
	rt.Handle("GET", "/api/varliklar/{key...}", func(c *Ctx) (any, error) { return c.Params["key"], nil })
	rt.Handle("GET", "/api/boom", func(c *Ctx) (any, error) { return nil, errors.New("secret detail") })
	rt.Handle("GET", "/api/yok", func(c *Ctx) (any, error) { return nil, NotFound("Yol bulunamadı: Y99") })
	rt.Handle("POST", "/api/liste", func(c *Ctx) (any, error) {
		return nil, BadRequest("bozuk", map[string]any{"satir": 3})
	})
	return rt
}

func do(h http.Handler, method, target string, hdr ...string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, nil)
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Set(hdr[i], hdr[i+1])
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func errorOf(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var body struct {
		Error map[string]any `json:"hata"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("body is not JSON: %q", rec.Body.String())
	}
	return body.Error
}

func TestRouterMatchesParamsAndTrailingSlash(t *testing.T) {
	rt := testRouter()
	for _, target := range []string{"/api/yollar/Y01", "/api/yollar/Y01/", "/api/yollar/Y01//"} {
		rec := do(rt, "GET", target)
		if rec.Code != 200 || rec.Body.String() != `{"id":"Y01"}` {
			t.Fatalf("%s → %d %s", target, rec.Code, rec.Body.String())
		}
	}
	if rec := do(rt, "GET", "/api/yollar%2FY%C3%BC"); rec.Code != 404 {
		t.Fatalf("encoded slash must not match a param route: %d", rec.Code)
	}
	if rec := do(rt, "GET", "/api/yollar/Y%C3%BC"); rec.Body.String() != `{"id":"Yü"}` {
		t.Fatalf("param not decoded: %s", rec.Body.String())
	}
}

func TestRouterCatchAll(t *testing.T) {
	rt := testRouter()
	rec := do(rt, "GET", "/api/varliklar/seed/yollar.json")
	if rec.Body.String() != `"seed/yollar.json"` {
		t.Fatalf("got %s", rec.Body.String())
	}
	if rec := do(rt, "GET", "/api/varliklar"); rec.Code != 404 {
		t.Fatalf("catch-all needs at least one segment: %d", rec.Code)
	}
}

func TestRouter404And405(t *testing.T) {
	rt := testRouter()
	rec := do(rt, "GET", "/api/yoktur")
	if rec.Code != 404 {
		t.Fatalf("404 expected, got %d", rec.Code)
	}
	e := errorOf(t, rec)
	if e["kod"] != float64(404) || e["mesaj"] != "API adresi bulunamadı: GET /api/yoktur" {
		t.Fatalf("404 body: %v", e)
	}
	rec = do(rt, "DELETE", "/api/yollar/Y01")
	if rec.Code != 405 || rec.Header().Get("Allow") != "GET, PATCH, PUT, OPTIONS" {
		t.Fatalf("405: %d Allow=%q", rec.Code, rec.Header().Get("Allow"))
	}
	if msg := errorOf(t, rec)["mesaj"]; msg != "Bu adreste DELETE yöntemi desteklenmiyor. İzinli: GET, PATCH, PUT, OPTIONS." {
		t.Fatalf("405 message: %v", msg)
	}
}

func TestRouterBadPercentEncoding(t *testing.T) {
	_, _, err := testRouter().Lookup("GET", "/api/yollar/%ZZ")
	wantBadRequest(t, err, "URL kodlaması bozuk.")
}

func TestErrorBodies(t *testing.T) {
	rt := testRouter()
	rec := do(rt, "GET", "/api/yok")
	if rec.Code != 404 || rec.Body.String() != `{"hata":{"kod":404,"mesaj":"Yol bulunamadı: Y99"}}` {
		t.Fatalf("got %d %s", rec.Code, rec.Body.String())
	}
	rec = do(rt, "POST", "/api/liste")
	if rec.Body.String() != `{"hata":{"kod":400,"mesaj":"bozuk","ayrintilar":{"satir":3}}}` {
		t.Fatalf("details: %s", rec.Body.String())
	}
	rec = do(rt, "GET", "/api/boom")
	if rec.Code != 500 || strings.Contains(rec.Body.String(), "secret") ||
		errorOf(t, rec)["mesaj"] != InternalErrorMessage {
		t.Fatalf("500 must be generic: %d %s", rec.Code, rec.Body.String())
	}
}

func TestJSONHeadersAndNoHTMLEscape(t *testing.T) {
	rt := NewRouter()
	rt.Handle("GET", "/x", func(c *Ctx) (any, error) { return map[string]string{"a": "<b>&ü"}, nil })
	rec := do(rt, "GET", "/x")
	if rec.Body.String() != `{"a":"<b>&ü"}` {
		t.Fatalf("body: %s", rec.Body.String())
	}
	h := rec.Header()
	if h.Get("Content-Type") != "application/json; charset=utf-8" || h.Get("Cache-Control") != "no-store" ||
		h.Get("Access-Control-Allow-Origin") != "*" || h.Get("Content-Length") != "14" {
		t.Fatalf("headers: %v", h)
	}
}

func TestGzipOnlyWhenAcceptedAndLarge(t *testing.T) {
	big := strings.Repeat("kış kalkanı ", 400)
	rt := NewRouter()
	rt.Handle("GET", "/big", func(c *Ctx) (any, error) { return big, nil })
	rt.Handle("GET", "/small", func(c *Ctx) (any, error) { return "x", nil })
	if rec := do(rt, "GET", "/big"); rec.Header().Get("Content-Encoding") != "" {
		t.Fatal("must not gzip without Accept-Encoding")
	}
	rec := do(rt, "GET", "/big", "Accept-Encoding", "br, gzip;q=0.8")
	if rec.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("expected gzip, headers %v", rec.Header())
	}
	zr, err := gzip.NewReader(rec.Body)
	if err != nil {
		t.Fatal(err)
	}
	plain, _ := io.ReadAll(zr)
	if string(plain) != `"`+big+`"` {
		t.Fatal("gzip body differs")
	}
	if rec := do(rt, "GET", "/small", "Accept-Encoding", "gzip"); rec.Header().Get("Content-Encoding") != "" {
		t.Fatal("small bodies are not compressed")
	}
	if rec := do(rt, "GET", "/big", "Accept-Encoding", "gzip;q=0"); rec.Header().Get("Content-Encoding") != "" {
		t.Fatal("gzip;q=0 must disable compression")
	}
}

func TestGuardRunsBefore404And405(t *testing.T) {
	rt := testRouter()
	rt.AddGuard(Guard{
		Match: func(p string) bool { return strings.HasPrefix(p, "/ic") },
		Check: func(r *http.Request) error {
			if r.Header.Get("X-Key") != "k" {
				return NewError(401, "anahtar yok")
			}
			return nil
		},
	})
	if rec := do(rt, "GET", "/ic/yok"); rec.Code != 401 {
		t.Fatalf("unknown /ic path without key must be 401, got %d", rec.Code)
	}
	if rec := do(rt, "GET", "/ic/yok", "X-Key", "k"); rec.Code != 404 {
		t.Fatalf("with key → 404, got %d", rec.Code)
	}
}

func TestRespondHandledAndRaw(t *testing.T) {
	rt := NewRouter()
	rt.Handle("GET", "/h", func(c *Ctx) (any, error) {
		c.W.WriteHeader(204)
		return nil, ErrHandled
	})
	rt.Handle("GET", "/r", func(c *Ctx) (any, error) {
		return &RawResponse{Status: 202, Headers: map[string]string{"Content-Type": "text/plain"}, Body: []byte("hi")}, nil
	})
	if rec := do(rt, "GET", "/h"); rec.Code != 204 || rec.Body.Len() != 0 {
		t.Fatalf("handled: %d %q", rec.Code, rec.Body.String())
	}
	rec := do(rt, "GET", "/r")
	if rec.Code != 202 || rec.Body.String() != "hi" || rec.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("raw: %d %q %v", rec.Code, rec.Body.String(), rec.Header())
	}
}

func TestRecoverMiddleware(t *testing.T) {
	h := Recover(nilLogger(), http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { panic("kaboom") }))
	rec := do(h, "GET", "/x")
	if rec.Code != 500 || errorOf(t, rec)["mesaj"] != InternalErrorMessage {
		t.Fatalf("recover: %d %s", rec.Code, rec.Body.String())
	}
}

func TestPreflight(t *testing.T) {
	h := Preflight(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { t.Fatal("must not reach") }))
	rec := do(h, "OPTIONS", "/api/yollar")
	if rec.Code != 204 || rec.Header().Get("Access-Control-Max-Age") != "86400" ||
		rec.Header().Get("Access-Control-Allow-Methods") != "GET, POST, PUT, PATCH, DELETE, OPTIONS" {
		t.Fatalf("preflight: %d %v", rec.Code, rec.Header())
	}
}
