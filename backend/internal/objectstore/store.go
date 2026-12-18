// Package objectstore abstracts S3-compatible object storage (MinIO / AWS S3)
// with a local-directory fallback used when no S3 endpoint is configured.
package objectstore

import (
	"context"
	"errors"
	"io"
	"time"
)

// ErrNotFound is returned when an object key does not exist.
var ErrNotFound = errors.New("objectstore: not found")

// ErrInvalidKey is returned for keys that are empty, absolute or try to escape a mount.
var ErrInvalidKey = errors.New("objectstore: invalid key")

// ErrReadOnly is returned by directory stores for keys outside every mount.
var ErrReadOnly = errors.New("objectstore: key is not under a writable mount")

// ObjectInfo describes a stored object.
type ObjectInfo struct {
	Key          string
	ContentType  string
	ETag         string
	Size         int64
	LastModified time.Time
}

// Store is the object storage contract used by the services.
type Store interface {
	Put(ctx context.Context, key string, r io.Reader, size int64, contentType string) (ObjectInfo, error)
	Get(ctx context.Context, key string) (io.ReadCloser, ObjectInfo, error)
	Stat(ctx context.Context, key string) (ObjectInfo, error)
	List(ctx context.Context, prefix string) ([]ObjectInfo, error)
	EnsureBucket(ctx context.Context) error
	Ping(ctx context.Context) error
}
