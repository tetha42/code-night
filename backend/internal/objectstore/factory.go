package objectstore

import (
	"errors"
	"path/filepath"
	"strings"
)

const (
	// BackendS3 and BackendDirectory are the names returned by FromEnv.
	BackendS3        = "s3"
	BackendDirectory = "directory"
)

func errorsIsNotFound(err error) bool { return errors.Is(err, ErrNotFound) }

// FromEnv builds a Store from environment variables: S3 when S3_ENDPOINT is
// set (S3_ACCESS_KEY, S3_SECRET_KEY, S3_BUCKET=kis-kalkani, S3_REGION=us-east-1,
// S3_USE_SSL=false), otherwise a directory store over SEED_DIR (data/seed)
// mounted at "seed/" and WEB_ROOT/geo (frontend/public/geo) mounted at "geo/".
func FromEnv(getenv func(string) string) (Store, string, error) {
	pick := func(key, def string) string {
		if v := strings.TrimSpace(getenv(key)); v != "" {
			return v
		}
		return def
	}
	if endpoint := pick("S3_ENDPOINT", ""); endpoint != "" {
		useSSL := false
		switch strings.ToLower(pick("S3_USE_SSL", "false")) {
		case "1", "true", "yes", "on":
			useSSL = true
		}
		st, err := NewS3(S3Config{
			Endpoint:  endpoint,
			AccessKey: pick("S3_ACCESS_KEY", ""),
			SecretKey: pick("S3_SECRET_KEY", ""),
			Bucket:    pick("S3_BUCKET", "kis-kalkani"),
			Region:    pick("S3_REGION", "us-east-1"),
			UseSSL:    useSSL,
		})
		return st, BackendS3, err
	}
	webRoot := pick("WEB_ROOT", "frontend/public")
	return NewDirectory("", map[string]string{
		"seed/": pick("SEED_DIR", "data/seed"),
		"geo/":  filepath.Join(webRoot, "geo"),
	}), BackendDirectory, nil
}
