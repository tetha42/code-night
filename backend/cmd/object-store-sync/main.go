// Command object-store-sync creates the bucket and uploads seed and geo assets.
package main

import (
	"context"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"time"

	"github.com/tetha42/code-night/backend/internal/objectstore"
)

func main() {
	seedDir := flag.String("seed-dir", "data/seed", "directory uploaded under seed/")
	geoDir := flag.String("geo-dir", "frontend/public/geo", "directory uploaded under geo/")
	wait := flag.Duration("wait", 0, "retry until object storage is reachable, up to this duration (0 = single attempt)")
	flag.Parse()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))

	if err := run(ctx, log, *seedDir, *geoDir, *wait); err != nil {
		log.Error("object-store-sync failed", "error", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, log *slog.Logger, seedDir, geoDir string, wait time.Duration) error {
	st, backend, err := objectstore.FromEnv(os.Getenv)
	if err != nil {
		return err
	}
	if backend != objectstore.BackendS3 {
		return fmt.Errorf("S3_ENDPOINT is not set; nothing to sync (backend=%s)", backend)
	}
	if err := waitReachable(ctx, log, st, wait); err != nil {
		return err
	}
	if err := st.EnsureBucket(ctx); err != nil {
		return err
	}
	total := 0
	for _, job := range []struct{ dir, prefix string }{{seedDir, "seed/"}, {geoDir, "geo/"}} {
		n, err := objectstore.SyncDirectory(ctx, st, job.dir, job.prefix)
		if err != nil {
			return fmt.Errorf("sync %s: %w", job.dir, err)
		}
		log.Info("synced", "dir", job.dir, "prefix", job.prefix, "uploaded", n)
		total += n
	}
	log.Info("object-store-sync done", "uploaded", total)
	return nil
}

func waitReachable(ctx context.Context, log *slog.Logger, st objectstore.Store, wait time.Duration) error {
	deadline := time.Now().Add(wait)
	for {
		pctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		err := st.Ping(pctx)
		cancel()
		if err == nil {
			return nil
		}
		if time.Now().After(deadline) || ctx.Err() != nil {
			return fmt.Errorf("object storage unreachable: %w", err)
		}
		log.Info("waiting for object storage", "error", err.Error())
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
}
