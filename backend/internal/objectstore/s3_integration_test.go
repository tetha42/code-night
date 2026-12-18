package objectstore

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"testing"
	"time"
)

func integrationStore(t *testing.T) Store {
	t.Helper()
	endpoint := os.Getenv("TEST_S3_ENDPOINT")
	if endpoint == "" {
		t.Skip("TEST_S3_ENDPOINT not set")
	}
	getenv := func(k string) string {
		return map[string]string{
			"TEST_S3_ACCESS_KEY": "test", "TEST_S3_SECRET_KEY": "testtesttest",
		}[k]
	}
	access, secret := os.Getenv("TEST_S3_ACCESS_KEY"), os.Getenv("TEST_S3_SECRET_KEY")
	if access == "" {
		access = getenv("TEST_S3_ACCESS_KEY")
	}
	if secret == "" {
		secret = getenv("TEST_S3_SECRET_KEY")
	}
	st, err := NewS3(S3Config{Endpoint: endpoint, AccessKey: access, SecretKey: secret, Bucket: "ks-test-" + time.Now().Format("150405"), Region: "us-east-1"})
	must(t, err)
	return st
}

func TestS3RoundTrip(t *testing.T) {
	st := integrationStore(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	must(t, st.Ping(ctx)) // bucket missing is fine for ping
	must(t, st.EnsureBucket(ctx))
	must(t, st.EnsureBucket(ctx)) // idempotent
	must(t, st.Ping(ctx))

	body := []byte(`{"hello":"world"}`)
	put, err := st.Put(ctx, "seed/x.json", bytes.NewReader(body), int64(len(body)), "application/json")
	must(t, err)
	if put.ETag == "" || put.Size != int64(len(body)) {
		t.Fatalf("put info = %+v", put)
	}
	rc, info, err := st.Get(ctx, "seed/x.json")
	must(t, err)
	got, _ := io.ReadAll(rc)
	rc.Close()
	if !bytes.Equal(got, body) || info.ETag != put.ETag || info.ContentType != "application/json" {
		t.Fatalf("get mismatch: %q %+v", got, info)
	}
	if _, err := st.Stat(ctx, "seed/none.json"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("stat missing: %v", err)
	}
	if _, _, err := st.Get(ctx, "seed/none.json"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("get missing: %v", err)
	}
	_, err = st.Put(ctx, "geo/y.json", bytes.NewReader([]byte("[]")), 2, "")
	must(t, err)
	seed, err := st.List(ctx, "seed/")
	must(t, err)
	if len(seed) != 1 || seed[0].Key != "seed/x.json" {
		t.Fatalf("list = %+v", seed)
	}
}

func TestS3SyncDirectoryIdempotent(t *testing.T) {
	st := integrationStore(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	must(t, st.EnsureBucket(ctx))
	src := t.TempDir()
	must(t, os.WriteFile(src+"/a.json", []byte(`{"a":1}`), 0o644))
	n, err := SyncDirectory(ctx, st, src, "seed/")
	must(t, err)
	if n != 1 {
		t.Fatalf("first = %d", n)
	}
	n, err = SyncDirectory(ctx, st, src, "seed/")
	must(t, err)
	if n != 0 {
		t.Fatalf("second = %d, want 0 (ETag md5 match)", n)
	}
}

func TestS3PingUnreachable(t *testing.T) {
	st, err := NewS3(S3Config{Endpoint: "127.0.0.1:1", AccessKey: "a", SecretKey: "b", Bucket: "x"})
	must(t, err)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if st.Ping(ctx) == nil {
		t.Fatal("expected error")
	}
}
