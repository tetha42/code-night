// Command core-api-server runs the Kış Kalkanı core HTTP service (port 3000).
//
// Environment: PORT, DATABASE_URL, SERVICE_KEY, AGENT_URL, WEATHER_FAULT, WEB_ROOT,
// SEED_DIR, S3_* (see internal/objectstore), MIGRATE_ON_START=true, LOG_LEVEL.
// Flag -healthcheck: GET /health on localhost, exit 0 when healthy (used by Docker HEALTHCHECK).
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/tetha42/code-night/backend/internal/buildinfo"
	"github.com/tetha42/code-night/backend/internal/coreapi"
	"github.com/tetha42/code-night/backend/internal/objectstore"
	"github.com/tetha42/code-night/backend/internal/store"
)

const shutdownGrace = 15 * time.Second

func main() {
	healthcheck := flag.Bool("healthcheck", false, "probe GET /health on localhost and exit 0/1")
	flag.Parse()
	cfg := coreapi.ConfigFromEnv(os.Getenv)
	if *healthcheck {
		os.Exit(probeHealth(cfg.Port))
	}
	log := newLogger(os.Getenv("LOG_LEVEL"))
	if err := run(cfg, log); err != nil {
		log.Error("core-api-server stopped with error", "error", err)
		os.Exit(1)
	}
}

func newLogger(level string) *slog.Logger {
	var lv slog.Level
	if err := lv.UnmarshalText([]byte(strings.ToUpper(level))); err != nil {
		lv = slog.LevelInfo
	}
	return slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: lv}))
}

// probeHealth returns the process exit code of the -healthcheck flag.
func probeHealth(port string) int {
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Get("http://" + net.JoinHostPort("127.0.0.1", port) + "/health")
	if err != nil {
		fmt.Fprintln(os.Stderr, "healthcheck failed:", err)
		return 1
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		fmt.Fprintln(os.Stderr, "healthcheck failed: status", resp.StatusCode)
		return 1
	}
	return 0
}

func run(cfg coreapi.Config, log *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		return errors.New("DATABASE_URL is required")
	}
	repo, err := store.Open(ctx, dsn)
	if err != nil {
		return fmt.Errorf("open database: %w", err)
	}
	defer repo.Close()
	if strings.EqualFold(os.Getenv("MIGRATE_ON_START"), "true") {
		if err := repo.Migrate(ctx); err != nil {
			return fmt.Errorf("migrate: %w", err)
		}
		log.Info("database migrations applied")
	}

	objects, backend, err := objectstore.FromEnv(os.Getenv)
	if err != nil {
		return fmt.Errorf("object store: %w", err)
	}
	if backend == objectstore.BackendS3 {
		ensureCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
		if err := objects.EnsureBucket(ensureCtx); err != nil {
			log.Warn("object storage bucket not ready (assets may fail)", "error", err)
		}
		cancel()
	}

	if cfg.UsesDefaultServiceKey() {
		log.Warn("SERVICE_KEY not set; using the development key (change it in production)")
	}
	if cfg.WeatherFault {
		log.Warn("WEATHER_FAULT is on: weather source starts in simulated outage")
	}
	srv := coreapi.New(cfg, coreapi.Deps{Repo: repo, Objects: objects, Logger: log})
	httpServer := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second, // agent proxy may wait up to its own timeout
		IdleTimeout:       90 * time.Second,
		MaxHeaderBytes:    1 << 16,
	}
	errCh := make(chan error, 1)
	go func() {
		log.Info("core-api-server listening", "addr", httpServer.Addr, "agent_url", cfg.AgentURL,
			"object_store", backend, "web_root", cfg.WebRoot, "version", buildinfo.Version, "commit", buildinfo.Commit)
		errCh <- httpServer.ListenAndServe()
	}()
	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
		log.Info("shutdown signal received, draining connections")
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownGrace)
	defer cancel()
	if err := httpServer.Shutdown(shutdownCtx); err != nil {
		return fmt.Errorf("graceful shutdown: %w", err)
	}
	return nil
}
