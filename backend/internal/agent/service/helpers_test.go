package service_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/tetha42/code-night/backend/internal/agent/service"
)

const (
	testKey   = "test-anahtari-cok-gizli-1234"
	sampleAsk = "Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider, hangi yoldan?"
)

type obj = map[string]any

// agent is a running agent service plus its captured step-log lines.
type agent struct {
	URL     string
	Svc     *service.Service
	DataDir string

	mu    sync.Mutex
	lines []string
}

// Lines returns a copy of the captured stdout log lines.
func (a *agent) Lines() []string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]string(nil), a.lines...)
}

// startAgent starts an agent against coreURL. tune may adjust the options.
func startAgent(t *testing.T, coreURL string, tune func(*service.Options)) *agent {
	t.Helper()
	a := &agent{DataDir: t.TempDir()}
	opt := service.Options{
		Config: service.Config{
			Port: 0, CoreURL: coreURL, Key: testKey, DataDir: a.DataDir, CoreTimeout: 2 * time.Second,
		},
		WarmUpWait: 50 * time.Millisecond,
		LogSink: func(line string) {
			a.mu.Lock()
			a.lines = append(a.lines, line)
			a.mu.Unlock()
		},
	}
	if tune != nil {
		tune(&opt)
	}
	a.Svc = service.New(opt)
	a.Svc.Prepare()
	srv := httptest.NewServer(a.Svc.Handler())
	a.URL = srv.URL
	ctx, cancel := context.WithCancel(context.Background())
	a.Svc.StartWarmUp(ctx, 0)
	t.Cleanup(func() {
		cancel()
		a.Svc.Close()
		srv.CloseClientConnections()
		srv.Close()
	})
	return a
}

// closedAddress returns an address nobody listens on (connection refused).
func closedAddress(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	ln.Close()
	return "http://" + addr
}

type reply struct {
	Status  int
	Body    obj
	Raw     string
	Headers http.Header
}

type reqOpt struct {
	Method string
	Key    string
	JSON   any    // encoded as the body
	Raw    string // raw body (wins over JSON)
	Header map[string]string
}

func call(t *testing.T, base, path string, o reqOpt) reply {
	t.Helper()
	method := o.Method
	if method == "" {
		method = http.MethodGet
	}
	var body io.Reader
	switch {
	case o.Raw != "":
		body = strings.NewReader(o.Raw)
	case o.JSON != nil:
		raw, _ := json.Marshal(o.JSON)
		body = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, base+path, body)
	if err != nil {
		t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if o.Key != "" {
		req.Header.Set("X-Servis-Anahtari", o.Key)
	}
	for k, v := range o.Header {
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	r := reply{Status: resp.StatusCode, Raw: string(raw), Headers: resp.Header}
	_ = json.Unmarshal(raw, &r.Body)
	return r
}

// ask posts a question with the test key; hour < 0 means "no hour".
func ask(t *testing.T, base, question string, hour int) reply {
	t.Helper()
	payload := obj{"soru": question}
	if hour >= 0 {
		payload["saat"] = hour
	}
	return call(t, base, "/sor", reqOpt{Method: "POST", Key: testKey, JSON: payload})
}

// --- tiny accessors over decoded JSON ---

func list(v any) []any { l, _ := v.([]any); return l }

func strs(v any) []string {
	var out []string
	for _, e := range list(v) {
		s, _ := e.(string)
		out = append(out, s)
	}
	return out
}

func stepNames(r reply) []string {
	var names []string
	for _, s := range list(r.Body["adimlar"]) {
		names = append(names, s.(obj)["ad"].(string))
	}
	return names
}

func findStep(t *testing.T, r reply, name string) obj {
	t.Helper()
	for _, s := range list(r.Body["adimlar"]) {
		if m := s.(obj); m["ad"] == name {
			return m
		}
	}
	t.Fatalf("step %q not found in %v", name, stepNames(r))
	return nil
}

func hasStep(r reply, name string) bool {
	for _, n := range stepNames(r) {
		if n == name {
			return true
		}
	}
	return false
}

func anyLineContains(lines []string, parts ...string) bool {
	for _, l := range lines {
		ok := true
		for _, p := range parts {
			ok = ok && strings.Contains(l, p)
		}
		if ok {
			return true
		}
	}
	return false
}

func waitUntil(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(15 * time.Millisecond)
	}
	t.Fatalf("timeout waiting for %s", what)
}
