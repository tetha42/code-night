package objectstore

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
)

type directoryStore struct {
	mounts []mount // sorted by prefix length, longest first
	mu     sync.Mutex
	hashes map[string]cachedHash
}

type mount struct{ prefix, dir string }

type cachedHash struct {
	size    int64
	modNano int64
	etag    string
}

// NewDirectory builds a filesystem-backed store. mounts maps key prefixes
// (e.g. "seed/") to directories (e.g. "data/seed"). Keys are resolved under
// the matching mount only; traversal outside the mount directory is rejected.
func NewDirectory(root string, mounts map[string]string) Store {
	d := &directoryStore{hashes: map[string]cachedHash{}}
	for prefix, dir := range mounts {
		if prefix != "" && !strings.HasSuffix(prefix, "/") {
			prefix += "/"
		}
		d.mounts = append(d.mounts, mount{prefix: prefix, dir: joinRoot(root, dir)})
	}
	sort.Slice(d.mounts, func(i, j int) bool { return len(d.mounts[i].prefix) > len(d.mounts[j].prefix) })
	return d
}

func joinRoot(root, dir string) string {
	if root == "" || filepath.IsAbs(dir) {
		return dir
	}
	return filepath.Join(root, dir)
}

// resolve maps a key to a filesystem path guaranteed to be inside its mount.
func (d *directoryStore) resolve(key string) (string, error) {
	if key == "" || strings.HasPrefix(key, "/") || strings.ContainsAny(key, "\x00\\") {
		return "", ErrInvalidKey
	}
	for _, seg := range strings.Split(key, "/") {
		if seg == ".." || seg == "." || seg == "" {
			return "", ErrInvalidKey
		}
	}
	for _, m := range d.mounts {
		if !strings.HasPrefix(key, m.prefix) {
			continue
		}
		rel := strings.TrimPrefix(key, m.prefix)
		if rel == "" {
			return "", ErrInvalidKey
		}
		full := filepath.Join(m.dir, filepath.FromSlash(rel))
		if !within(m.dir, full) {
			return "", ErrInvalidKey
		}
		// Block symlink escapes when the target already exists.
		if real, err := filepath.EvalSymlinks(full); err == nil {
			if realRoot, err := filepath.EvalSymlinks(m.dir); err == nil && !within(realRoot, real) {
				return "", ErrInvalidKey
			}
		}
		return full, nil
	}
	return "", fmt.Errorf("%w: %s", ErrNotFound, key)
}

func within(root, target string) bool {
	rel, err := filepath.Rel(root, target)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

func contentTypeFor(name string) string {
	switch strings.ToLower(path.Ext(name)) {
	case ".json":
		return "application/json"
	case ".geojson":
		return "application/geo+json"
	case ".csv":
		return "text/csv; charset=utf-8"
	case ".svg":
		return "image/svg+xml"
	}
	if t := mime.TypeByExtension(path.Ext(name)); t != "" {
		return t
	}
	return "application/octet-stream"
}

func (d *directoryStore) etagOf(full string, fi fs.FileInfo) (string, error) {
	d.mu.Lock()
	c, ok := d.hashes[full]
	d.mu.Unlock()
	if ok && c.size == fi.Size() && c.modNano == fi.ModTime().UnixNano() {
		return c.etag, nil
	}
	f, err := os.Open(full)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	etag := hex.EncodeToString(h.Sum(nil))
	d.mu.Lock()
	d.hashes[full] = cachedHash{size: fi.Size(), modNano: fi.ModTime().UnixNano(), etag: etag}
	d.mu.Unlock()
	return etag, nil
}

func (d *directoryStore) info(key, full string) (ObjectInfo, error) {
	fi, err := os.Stat(full)
	if err != nil || fi.IsDir() {
		return ObjectInfo{}, fmt.Errorf("%w: %s", ErrNotFound, key)
	}
	etag, err := d.etagOf(full, fi)
	if err != nil {
		return ObjectInfo{}, fmt.Errorf("objectstore: hash %q: %w", key, err)
	}
	return ObjectInfo{Key: key, ContentType: contentTypeFor(key), ETag: etag, Size: fi.Size(), LastModified: fi.ModTime().UTC()}, nil
}

func (d *directoryStore) Stat(ctx context.Context, key string) (ObjectInfo, error) {
	full, err := d.resolve(key)
	if err != nil {
		return ObjectInfo{}, err
	}
	return d.info(key, full)
}

func (d *directoryStore) Get(ctx context.Context, key string) (io.ReadCloser, ObjectInfo, error) {
	full, err := d.resolve(key)
	if err != nil {
		return nil, ObjectInfo{}, err
	}
	info, err := d.info(key, full)
	if err != nil {
		return nil, ObjectInfo{}, err
	}
	f, err := os.Open(full)
	if err != nil {
		return nil, ObjectInfo{}, fmt.Errorf("%w: %s", ErrNotFound, key)
	}
	return f, info, nil
}

func (d *directoryStore) Put(ctx context.Context, key string, r io.Reader, size int64, contentType string) (ObjectInfo, error) {
	full, err := d.resolve(key)
	if err != nil {
		if errorsIsNotFound(err) {
			return ObjectInfo{}, fmt.Errorf("%w: %s", ErrReadOnly, key)
		}
		return ObjectInfo{}, err
	}
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		return ObjectInfo{}, fmt.Errorf("objectstore: mkdir: %w", err)
	}
	tmp, err := os.CreateTemp(filepath.Dir(full), ".put-*")
	if err != nil {
		return ObjectInfo{}, fmt.Errorf("objectstore: temp file: %w", err)
	}
	defer os.Remove(tmp.Name())
	_, copyErr := io.Copy(tmp, r)
	closeErr := tmp.Close()
	if copyErr != nil || closeErr != nil {
		return ObjectInfo{}, fmt.Errorf("objectstore: write %q: %v %v", key, copyErr, closeErr)
	}
	if err := os.Chmod(tmp.Name(), 0o644); err != nil {
		return ObjectInfo{}, err
	}
	if err := os.Rename(tmp.Name(), full); err != nil {
		return ObjectInfo{}, fmt.Errorf("objectstore: commit %q: %w", key, err)
	}
	return d.info(key, full)
}

func (d *directoryStore) List(ctx context.Context, prefix string) ([]ObjectInfo, error) {
	out := []ObjectInfo{}
	for _, m := range d.mounts {
		// Mount contributes if its prefix and the query prefix overlap.
		if !strings.HasPrefix(m.prefix, prefix) && !strings.HasPrefix(prefix, m.prefix) {
			continue
		}
		err := filepath.WalkDir(m.dir, func(p string, e fs.DirEntry, err error) error {
			if err != nil {
				if os.IsNotExist(err) {
					return nil
				}
				return err
			}
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if e.IsDir() || strings.HasPrefix(e.Name(), ".") {
				return nil
			}
			rel, _ := filepath.Rel(m.dir, p)
			key := m.prefix + filepath.ToSlash(rel)
			if !strings.HasPrefix(key, prefix) {
				return nil
			}
			if info, err := d.info(key, p); err == nil {
				out = append(out, info)
			}
			return nil
		})
		if err != nil {
			return nil, fmt.Errorf("objectstore: list %q: %w", prefix, err)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Key < out[j].Key })
	return out, nil
}

// EnsureBucket creates mount directories that do not exist yet.
func (d *directoryStore) EnsureBucket(ctx context.Context) error {
	for _, m := range d.mounts {
		if err := os.MkdirAll(m.dir, 0o755); err != nil {
			return fmt.Errorf("objectstore: create %s: %w", m.dir, err)
		}
	}
	return nil
}

func (d *directoryStore) Ping(ctx context.Context) error {
	for _, m := range d.mounts {
		if fi, err := os.Stat(m.dir); err != nil || !fi.IsDir() {
			return fmt.Errorf("objectstore: directory %s unavailable", m.dir)
		}
	}
	return nil
}
