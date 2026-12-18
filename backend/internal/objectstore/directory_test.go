package objectstore

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"testing"
)

func newTestDirectory(t *testing.T) (Store, string, string) {
	t.Helper()
	root := t.TempDir()
	seed, geo := filepath.Join(root, "seed"), filepath.Join(root, "geo")
	for _, d := range []string{seed, geo} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	must(t, os.WriteFile(filepath.Join(seed, "a.json"), []byte(`{"a":1}`), 0o644))
	must(t, os.WriteFile(filepath.Join(geo, "g.json"), []byte(`[]`), 0o644))
	must(t, os.WriteFile(filepath.Join(root, "secret.txt"), []byte("top secret"), 0o644))
	return NewDirectory("", map[string]string{"seed/": seed, "geo/": geo}), root, seed
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func TestDirectoryGetStatETag(t *testing.T) {
	st, _, _ := newTestDirectory(t)
	ctx := context.Background()
	rc, info, err := st.Get(ctx, "seed/a.json")
	must(t, err)
	defer rc.Close()
	body, _ := io.ReadAll(rc)
	if string(body) != `{"a":1}` {
		t.Fatalf("body = %q", body)
	}
	sum := sha256.Sum256(body)
	if info.ETag != hex.EncodeToString(sum[:]) || info.Size != 7 || info.ContentType != "application/json" {
		t.Fatalf("info = %+v", info)
	}
	st2, err := st.Stat(ctx, "seed/a.json")
	must(t, err)
	if st2.ETag != info.ETag {
		t.Fatal("etag not stable")
	}
	if _, err := st.Stat(ctx, "seed/missing.json"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("want ErrNotFound, got %v", err)
	}
	if _, err := st.Stat(ctx, "unknown/a.json"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unmounted prefix: %v", err)
	}
}

func TestDirectoryETagChangesWithContent(t *testing.T) {
	st, _, _ := newTestDirectory(t)
	ctx := context.Background()
	a, _ := st.Stat(ctx, "seed/a.json")
	_, err := st.Put(ctx, "seed/a.json", bytes.NewReader([]byte(`{"a":2}`)), 7, "application/json")
	must(t, err)
	b, _ := st.Stat(ctx, "seed/a.json")
	if a.ETag == b.ETag {
		t.Fatal("etag should change when content changes")
	}
}

func TestDirectoryTraversalRejected(t *testing.T) {
	st, root, seed := newTestDirectory(t)
	ctx := context.Background()
	must(t, os.Symlink(filepath.Join(root, "secret.txt"), filepath.Join(seed, "link.txt")))
	bad := []string{
		"seed/../secret.txt", "seed/..", "../secret.txt", "/etc/passwd", "seed//a.json",
		"seed/./a.json", "seed/..\\secret.txt", "seed/a.json\x00.png", "", "seed/", "seed/link.txt",
	}
	for _, key := range bad {
		if _, _, err := st.Get(ctx, key); err == nil {
			t.Errorf("Get(%q) should fail", key)
		}
		if _, err := st.Stat(ctx, key); err == nil {
			t.Errorf("Stat(%q) should fail", key)
		}
		if _, err := st.Put(ctx, key, bytes.NewReader([]byte("x")), 1, ""); err == nil {
			t.Errorf("Put(%q) should fail", key)
		}
	}
	if b, _ := os.ReadFile(filepath.Join(root, "secret.txt")); string(b) != "top secret" {
		t.Fatal("secret file modified")
	}
}

func TestDirectoryPutListAndReadOnly(t *testing.T) {
	st, _, _ := newTestDirectory(t)
	ctx := context.Background()
	info, err := st.Put(ctx, "seed/sub/new.csv", bytes.NewReader([]byte("a,b")), 3, "text/csv")
	must(t, err)
	if info.Size != 3 || info.Key != "seed/sub/new.csv" {
		t.Fatalf("info = %+v", info)
	}
	if _, err := st.Put(ctx, "archive/x.json", bytes.NewReader(nil), 0, ""); !errors.Is(err, ErrReadOnly) {
		t.Fatalf("want ErrReadOnly, got %v", err)
	}
	all, err := st.List(ctx, "")
	must(t, err)
	keys := []string{}
	for _, o := range all {
		keys = append(keys, o.Key)
	}
	want := []string{"geo/g.json", "seed/a.json", "seed/sub/new.csv"}
	if len(keys) != len(want) {
		t.Fatalf("keys = %v", keys)
	}
	for i := range want {
		if keys[i] != want[i] {
			t.Fatalf("keys = %v, want %v", keys, want)
		}
	}
	seedOnly, _ := st.List(ctx, "seed/")
	if len(seedOnly) != 2 {
		t.Fatalf("seed list = %d", len(seedOnly))
	}
	none, _ := st.List(ctx, "nothing/")
	if len(none) != 0 {
		t.Fatalf("expected empty list")
	}
}

func TestDirectoryPingEnsure(t *testing.T) {
	root := t.TempDir()
	st := NewDirectory(root, map[string]string{"seed/": "s"})
	ctx := context.Background()
	if st.Ping(ctx) == nil {
		t.Fatal("ping should fail before directory exists")
	}
	must(t, st.EnsureBucket(ctx))
	must(t, st.Ping(ctx))
}

func TestFromEnv(t *testing.T) {
	env := map[string]string{}
	get := func(k string) string { return env[k] }
	st, kind, err := FromEnv(get)
	if err != nil || kind != BackendDirectory || st == nil {
		t.Fatalf("directory fallback: %v %s", err, kind)
	}
	env["S3_ENDPOINT"] = "127.0.0.1:1"
	st, kind, err = FromEnv(get)
	if err != nil || kind != BackendS3 || st == nil {
		t.Fatalf("s3: %v %s", err, kind)
	}
}
