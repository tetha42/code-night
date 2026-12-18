package store

import (
	"context"
	"errors"
	"fmt"
	"runtime"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Postgres is the PostgreSQL implementation of Repository.
type Postgres struct {
	pool *pgxpool.Pool
}

var _ Repository = (*Postgres)(nil)

// isoMillis is the wire format of every timestamp in the API (UTC, milliseconds).
const isoMillis = "2006-01-02T15:04:05.000Z"

// queryer is the read/write surface shared by *pgxpool.Pool and pgx.Tx, so the
// same query helpers run inside or outside a transaction.
type queryer interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

// Open connects to PostgreSQL using a DSN (URL or key=value form). pgx caches
// prepared statements per connection (statement cache mode), so repeated queries
// skip the parse step. Pool sizing: pool_max_conns / pool_min_conns in the DSN
// win; otherwise max = max(8, 2*CPUs). It does not run migrations: call Migrate.
func Open(ctx context.Context, dsn string) (*Postgres, error) {
	if strings.TrimSpace(dsn) == "" {
		return nil, errors.New("store: empty database DSN (set DATABASE_URL)")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, fmt.Errorf("store: parse DSN: %w", err)
	}
	if !strings.Contains(dsn, "pool_max_conns") {
		cfg.MaxConns = int32(max(8, 2*runtime.NumCPU()))
	}
	if !strings.Contains(dsn, "pool_max_conn_lifetime") {
		cfg.MaxConnLifetime = 30 * time.Minute
	}
	if !strings.Contains(dsn, "pool_health_check_period") {
		cfg.HealthCheckPeriod = 30 * time.Second
	}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("store: connect: %w", err)
	}
	return &Postgres{pool: pool}, nil
}

// WaitReady pings until the database answers or ctx ends (container start-up).
func (p *Postgres) WaitReady(ctx context.Context, every time.Duration) error {
	for {
		err := p.Ping(ctx)
		if err == nil {
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("store: database not ready: %w (last error: %v)", ctx.Err(), err)
		case <-time.After(every):
		}
	}
}

// Ping checks connectivity.
func (p *Postgres) Ping(ctx context.Context) error { return p.pool.Ping(ctx) }

// Close releases the pool.
func (p *Postgres) Close() { p.pool.Close() }

// inTx runs fn in a transaction: commit on nil, rollback on error or panic.
func (p *Postgres) inTx(ctx context.Context, fn func(tx pgx.Tx) error) error {
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("store: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }() // no-op after a successful commit
	if err := fn(tx); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("store: commit: %w", err)
	}
	return nil
}

// nowMillis is the current UTC time truncated to what the column stores.
func nowMillis() time.Time { return time.Now().UTC().Truncate(time.Millisecond) }

// formatTime renders a stored timestamp in the API format.
func formatTime(t time.Time) string { return t.UTC().Format(isoMillis) }
