package objectstore

import (
	"context"
	"crypto/md5"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// SyncDirectory uploads every regular file under dir to st as prefix+relpath,
// skipping objects whose size and ETag already match. Returns the upload count.
func SyncDirectory(ctx context.Context, st Store, dir, prefix string) (uploaded int, err error) {
	err = filepath.WalkDir(dir, func(p string, e fs.DirEntry, werr error) error {
		if werr != nil {
			return werr
		}
		if e.IsDir() || strings.HasPrefix(e.Name(), ".") {
			return nil
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		rel, _ := filepath.Rel(dir, p)
		key := prefix + filepath.ToSlash(rel)
		fi, err := e.Info()
		if err != nil {
			return err
		}
		md5sum, sha, err := localHashes(p)
		if err != nil {
			return err
		}
		cur, err := st.Stat(ctx, key)
		if err == nil && cur.Size == fi.Size() && (cur.ETag == md5sum || cur.ETag == sha) {
			return nil
		}
		if err != nil && !errors.Is(err, ErrNotFound) {
			return err
		}
		f, err := os.Open(p)
		if err != nil {
			return err
		}
		defer f.Close()
		if _, err := st.Put(ctx, key, f, fi.Size(), contentTypeFor(p)); err != nil {
			return fmt.Errorf("upload %s: %w", key, err)
		}
		uploaded++
		return nil
	})
	return uploaded, err
}

func localHashes(p string) (md5hex, sha256hex string, err error) {
	f, err := os.Open(p)
	if err != nil {
		return "", "", err
	}
	defer f.Close()
	m, s := md5.New(), sha256.New()
	if _, err := io.Copy(io.MultiWriter(m, s), f); err != nil {
		return "", "", err
	}
	return hex.EncodeToString(m.Sum(nil)), hex.EncodeToString(s.Sum(nil)), nil
}
