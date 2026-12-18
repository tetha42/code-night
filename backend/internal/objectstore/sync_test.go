package objectstore

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestSyncDirectoryUploadsAndSkipsUnchanged(t *testing.T) {
	src := t.TempDir()
	must(t, os.WriteFile(filepath.Join(src, "a.json"), []byte(`{"x":1}`), 0o644))
	must(t, os.MkdirAll(filepath.Join(src, "nested"), 0o755))
	must(t, os.WriteFile(filepath.Join(src, "nested", "b.csv"), []byte("1,2"), 0o644))
	must(t, os.WriteFile(filepath.Join(src, ".hidden"), []byte("x"), 0o644))

	dst := t.TempDir()
	st := NewDirectory("", map[string]string{"seed/": dst})
	ctx := context.Background()

	n, err := SyncDirectory(ctx, st, src, "seed/")
	must(t, err)
	if n != 2 {
		t.Fatalf("first sync uploaded %d, want 2", n)
	}
	if _, err := os.Stat(filepath.Join(dst, "nested", "b.csv")); err != nil {
		t.Fatal(err)
	}
	n, err = SyncDirectory(ctx, st, src, "seed/")
	must(t, err)
	if n != 0 {
		t.Fatalf("second sync uploaded %d, want 0", n)
	}
	must(t, os.WriteFile(filepath.Join(src, "a.json"), []byte(`{"x":2}`), 0o644))
	n, err = SyncDirectory(ctx, st, src, "seed/")
	must(t, err)
	if n != 1 {
		t.Fatalf("changed sync uploaded %d, want 1", n)
	}
	if _, err := SyncDirectory(ctx, st, filepath.Join(src, "missing"), "seed/"); err == nil {
		t.Fatal("missing dir should error")
	}
}
