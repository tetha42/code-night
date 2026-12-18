package coreclient

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func kindOf(t *testing.T, err error) string {
	t.Helper()
	e, ok := err.(*Error)
	if !ok {
		t.Fatalf("want *Error, got %v", err)
	}
	return e.Kind()
}

func TestClassification(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get(KeyHeader) != "k" && r.URL.Path != "/health" {
			w.WriteHeader(401)
			_, _ = w.Write([]byte(`{"hata":{"kod":401,"mesaj":"anahtar yok"}}`))
			return
		}
		switch r.URL.Path {
		case "/ok":
			_, _ = w.Write([]byte(`{"a":1}`))
		case "/bad":
			w.WriteHeader(400)
			_, _ = w.Write([]byte(`{"hata":{"mesaj":"geçersiz"}}`))
		case "/down":
			w.WriteHeader(503)
			_, _ = w.Write([]byte(`{"hata":{"mesaj":"hava yok"}}`))
		case "/html":
			_, _ = w.Write([]byte("<html>"))
		case "/slow":
			time.Sleep(300 * time.Millisecond)
		case "/health":
			_, _ = w.Write([]byte(`{}`))
		}
	}))
	defer srv.Close()
	c := New(Config{BaseURL: srv.URL + "/", Key: "k", Timeout: 100 * time.Millisecond})
	ctx := context.Background()

	var out map[string]any
	if err := c.Do(ctx, "GET", "/ok", nil, &out); err != nil || out["a"] != 1.0 {
		t.Fatalf("ok: %v %v", out, err)
	}
	cases := map[string]string{"/bad": KindRequest, "/down": KindService, "/html": KindBadResponse, "/slow": KindTimeout}
	for path, want := range cases {
		if got := kindOf(t, c.Do(ctx, "GET", path, nil, &out)); got != want {
			t.Errorf("%s → %s, want %s", path, got, want)
		}
	}
	if err := New(Config{BaseURL: srv.URL, Key: "zz", Timeout: time.Second}).Do(ctx, "GET", "/ok", nil, &out); kindOf(t, err) != KindAuth {
		t.Error("401 must be yetki")
	}
	if !c.Healthy(ctx) {
		t.Error("health")
	}

	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	addr := ln.Addr().String()
	ln.Close()
	dead := New(Config{BaseURL: "http://" + addr, Key: "k"})
	err := dead.Do(ctx, "GET", "/ok", nil, &out)
	if kindOf(t, err) != KindConnection || !err.(*Error).Unreachable() || dead.Healthy(ctx) {
		t.Error("closed port must be baglanti/unreachable")
	}
}
