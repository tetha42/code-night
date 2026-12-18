// Command database-seed applies the embedded schema migrations and imports the
// seed data (settlements, roads, hourly weather) into PostgreSQL.
//
//	database-seed                 upsert seed data (manual road statuses are kept)
//	database-seed -if-empty       import only when the tables are empty (compose start-up)
//	database-seed -reset          wipe all tables, history included, then import
//
// Configuration: DATABASE_URL (required), SEED_DIR (default data/seed, overridden by -seed-dir).
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/tetha42/code-night/backend/internal/store"
)

type options struct {
	reset, ifEmpty bool
	seedDir        string
	waitFor        time.Duration
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:], os.Getenv, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "database-seed: HATA:", err)
		os.Exit(1)
	}
}

func parseOptions(args []string, getenv func(string) string) (options, error) {
	defaultDir := getenv("SEED_DIR")
	if defaultDir == "" {
		defaultDir = "data/seed"
	}
	var o options
	fs := flag.NewFlagSet("database-seed", flag.ContinueOnError)
	fs.BoolVar(&o.reset, "reset", false, "wipe all tables (history included) and restore the seed road statuses")
	fs.BoolVar(&o.ifEmpty, "if-empty", false, "import only when the database has no data yet")
	fs.StringVar(&o.seedDir, "seed-dir", defaultDir, "directory with yerlesimler.json, yollar.json, hava.json")
	fs.DurationVar(&o.waitFor, "wait", 60*time.Second, "how long to wait for the database to accept connections")
	if err := fs.Parse(args); err != nil {
		return o, err
	}
	if o.reset && o.ifEmpty {
		return o, errors.New("-reset and -if-empty cannot be combined")
	}
	return o, nil
}

func run(ctx context.Context, args []string, getenv func(string) string, out io.Writer) error {
	o, err := parseOptions(args, getenv)
	if err != nil {
		return err
	}
	dsn := getenv("DATABASE_URL")
	if dsn == "" {
		return errors.New("DATABASE_URL is not set")
	}
	db, err := store.Open(ctx, dsn)
	if err != nil {
		return err
	}
	defer db.Close()

	waitCtx, cancel := context.WithTimeout(ctx, o.waitFor)
	defer cancel()
	if err := db.WaitReady(waitCtx, time.Second); err != nil {
		return err
	}
	if err := db.Migrate(ctx); err != nil {
		return err
	}
	fmt.Fprintln(out, "migrations: up to date")

	if o.ifEmpty {
		res, err := db.ImportSeedIfEmpty(ctx, o.seedDir)
		if err != nil {
			return err
		}
		if res == nil {
			fmt.Fprintln(out, "seed: database already has data, nothing imported")
			return nil
		}
		printResult(out, *res, false)
		return nil
	}
	res, err := db.ImportSeed(ctx, store.SeedOptions{Dir: o.seedDir, Reset: o.reset})
	if err != nil {
		return err
	}
	printResult(out, res, o.reset)
	return nil
}

func printResult(out io.Writer, r store.SeedResult, reset bool) {
	suffix := ""
	if reset {
		suffix = " (after reset)"
	}
	fmt.Fprintf(out, "seed: imported%s: %d settlements, %d roads, %d hourly weather rows\n",
		suffix, r.Settlements, r.Roads, r.Weather)
}
