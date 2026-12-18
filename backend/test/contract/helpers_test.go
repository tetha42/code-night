//go:build contract

// Package contract_test is a black-box HTTP contract suite for the core and
// agent services. It only speaks HTTP, so it passes against the legacy Node
// implementation and the Go rewrite alike.
//
// Environment: BASE_URL (core), AGENT_URL (agent), SERVICE_KEY.
// Assumes a freshly seeded database. Tests run serially; every mutating test
// restores the state it changed.
package contract_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"
)

func envOr(name, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(name)); v != "" {
		return strings.TrimRight(v, "/")
	}
	return fallback
}

var (
	baseURL    = envOr("BASE_URL", "http://127.0.0.1:3000")
	agentURL   = envOr("AGENT_URL", "http://127.0.0.1:3100")
	serviceKey = envOr("SERVICE_KEY", "kis-kalkani-gelistirme-anahtari")
)

var httpClient = &http.Client{
	Timeout: 30 * time.Second,
	// Contract tests must see redirects, never follow them.
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	Transport: &http.Transport{
		MaxIdleConns:        200,
		MaxIdleConnsPerHost: 200,
		DisableCompression:  true,
	},
}

// response is one captured HTTP answer.
type response struct {
	Status int
	Header http.Header
	Body   []byte
	parsed any
	isJSON bool
	done   bool
}

// JSON decodes the body once (numbers become float64); invalid JSON yields nil.
func (r *response) JSON() any {
	if !r.done {
		r.done = true
		dec := json.NewDecoder(bytes.NewReader(r.Body))
		r.isJSON = dec.Decode(&r.parsed) == nil
	}
	return r.parsed
}

func (r *response) Text() string { return string(r.Body) }

// requestOption customises one request.
type requestOption func(*requestSpec)

type requestSpec struct {
	base    string
	body    io.Reader
	headers map[string]string
}

func withJSON(v any) requestOption {
	return func(s *requestSpec) {
		raw, _ := json.Marshal(v)
		s.body = bytes.NewReader(raw)
		s.headers["Content-Type"] = "application/json"
	}
}

func withRaw(body string) requestOption {
	return func(s *requestSpec) {
		s.body = strings.NewReader(body)
		s.headers["Content-Type"] = "application/json"
	}
}

func withHeader(name, value string) requestOption {
	return func(s *requestSpec) { s.headers[name] = value }
}

func withKey(key string) requestOption { return withHeader("X-Servis-Anahtari", key) }

func withBase(base string) requestOption { return func(s *requestSpec) { s.base = base } }

// send performs the request; transport errors fail the test immediately.
func send(t testing.TB, method, path string, opts ...requestOption) *response {
	t.Helper()
	spec := &requestSpec{base: baseURL, headers: map[string]string{}}
	for _, o := range opts {
		o(spec)
	}
	req, err := http.NewRequest(method, spec.base+path, spec.body)
	if err != nil {
		t.Fatalf("build %s %s: %v", method, path, err)
	}
	for k, v := range spec.headers {
		req.Header.Set(k, v)
	}
	res, err := httpClient.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatalf("read %s %s: %v", method, path, err)
	}
	return &response{Status: res.StatusCode, Header: res.Header, Body: body}
}

// core request helpers.
func get(t testing.TB, path string, o ...requestOption) *response { return send(t, "GET", path, o...) }

func post(t testing.TB, path string, body any, o ...requestOption) *response {
	return send(t, "POST", path, append([]requestOption{withJSON(body)}, o...)...)
}

func patch(t testing.TB, path string, body any, o ...requestOption) *response {
	return send(t, "PATCH", path, append([]requestOption{withJSON(body)}, o...)...)
}

// getOK fetches a path, requires 200 and returns the decoded JSON.
func getOK(t testing.TB, path string, o ...requestOption) any {
	t.Helper()
	r := get(t, path, o...)
	if r.Status != 200 {
		t.Fatalf("GET %s = %d, body %.200s", path, r.Status, r.Body)
	}
	return r.JSON()
}

// internal (/ic/*) helpers: always carry the shared key unless overridden.
func icGet(t testing.TB, path string, o ...requestOption) *response {
	return get(t, path, append([]requestOption{withKey(serviceKey)}, o...)...)
}

func icPost(t testing.TB, path string, body any, o ...requestOption) *response {
	return post(t, path, body, append([]requestOption{withKey(serviceKey)}, o...)...)
}

func icPostOK(t testing.TB, path string, body any) any {
	t.Helper()
	r := icPost(t, path, body)
	if r.Status != 200 {
		t.Fatalf("POST %s = %d, body %.200s", path, r.Status, r.Body)
	}
	return r.JSON()
}

// --- assertions -------------------------------------------------------------

// wantStatus fails unless the response has the given status.
func wantStatus(t testing.TB, r *response, status int) {
	t.Helper()
	if r.Status != status {
		t.Fatalf("status = %d, want %d (body %.300s)", r.Status, status, r.Body)
	}
}

// wantError checks the {"hata":{"kod":N,"mesaj":"..."}} contract.
func wantError(t testing.TB, r *response, status int) {
	t.Helper()
	wantStatus(t, r, status)
	h, ok := path(r.JSON(), "hata").(map[string]any)
	if !ok {
		t.Fatalf("error body has no hata object: %.300s", r.Body)
	}
	if kod, _ := h["kod"].(float64); int(kod) != status {
		t.Fatalf("hata.kod = %v, want %d", h["kod"], status)
	}
	if msg, _ := h["mesaj"].(string); msg == "" {
		t.Fatalf("hata.mesaj empty: %.300s", r.Body)
	}
}

func errorMessage(r *response) string {
	s, _ := path(r.JSON(), "hata", "mesaj").(string)
	return s
}

// path walks maps by string key and slices by int index; missing → nil.
func path(v any, steps ...any) any {
	for _, step := range steps {
		switch s := step.(type) {
		case string:
			m, ok := v.(map[string]any)
			if !ok {
				return nil
			}
			v = m[s]
		case int:
			a, ok := v.([]any)
			if !ok || s < 0 || s >= len(a) {
				return nil
			}
			v = a[s]
		}
	}
	return v
}

// equalJSON compares got with a JSON literal (key order irrelevant).
func equalJSON(t testing.TB, got any, wantLiteral string, what string) {
	t.Helper()
	var want any
	if err := json.Unmarshal([]byte(wantLiteral), &want); err != nil {
		t.Fatalf("bad expectation literal %q: %v", wantLiteral, err)
	}
	if !reflect.DeepEqual(got, want) {
		g, _ := json.Marshal(got)
		t.Fatalf("%s = %s, want %s", what, g, wantLiteral)
	}
}

func list(t testing.TB, v any, what string) []any {
	t.Helper()
	a, ok := v.([]any)
	if !ok {
		t.Fatalf("%s is not a JSON array: %v", what, v)
	}
	return a
}

func object(t testing.TB, v any, what string) map[string]any {
	t.Helper()
	m, ok := v.(map[string]any)
	if !ok {
		t.Fatalf("%s is not a JSON object: %v", what, v)
	}
	return m
}

func hasKeys(t testing.TB, v any, what string, keys ...string) {
	t.Helper()
	m := object(t, v, what)
	for _, k := range keys {
		if _, ok := m[k]; !ok {
			t.Fatalf("%s lacks field %q", what, k)
		}
	}
}

func num(v any) float64 { f, _ := v.(float64); return f }

func text(v any) string { s, _ := v.(string); return s }

// ids collects field "id" (or the given field) from an array of objects.
func field(t testing.TB, items []any, name string) []string {
	t.Helper()
	out := make([]string, 0, len(items))
	for _, it := range items {
		out = append(out, fmt.Sprint(path(it, name)))
	}
	return out
}

func sameStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func wantStrings(t testing.TB, got, want []string, what string) {
	t.Helper()
	if !sameStrings(got, want) {
		t.Fatalf("%s = %v, want %v", what, got, want)
	}
}

// equalJSONValue compares two decoded JSON values.
func equalJSONValue(t testing.TB, got, want any, what string) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		g, _ := json.Marshal(got)
		w, _ := json.Marshal(want)
		t.Fatalf("%s differs:\n got  %.400s\n want %.400s", what, g, w)
	}
}

func jsonOf(v any) string {
	raw, _ := json.Marshal(v)
	return string(raw)
}

func itoaF(v any) string { return fmt.Sprintf("%d", int(num(v))) }

func sortStrings(s []string) { sort.Strings(s) }
