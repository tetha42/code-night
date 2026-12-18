// Command road-closure-import sends a valilik road-closure list to the core API
// (port of the legacy `kapatmaKomutu` CLI, now over HTTP).
//
//	road-closure-import [-dry-run] [-api http://localhost:3000] [-who NAME] [-reason TEXT] <file.json>
//
// -dry-run validates the file locally and previews the effect with
// GET /api/analiz/izole-koyler?kapat=... (nothing is written). Otherwise the
// list is POSTed to /api/kapatma/ice-aktar. Exit codes: 0 ok, 1 error, 2 usage.
package main

import (
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"time"
)

const usage = "Kullanım: road-closure-import [-dry-run] [-api URL] [-who KİM] [-reason GEREKÇE] <kapatma_listesi.json>"

func main() {
	client := &http.Client{Timeout: 30 * time.Second}
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr, client))
}

// options are the parsed command-line flags.
type options struct {
	dryRun bool
	api    string
	who    string
	reason string
	file   string
}

// parseArgs accepts flags before or after the file name.
func parseArgs(args []string, stderr io.Writer) (options, bool) {
	opts := options{api: envOr("CORE_API_URL", "http://localhost:3000")}
	fs := flag.NewFlagSet("road-closure-import", flag.ContinueOnError)
	fs.SetOutput(stderr)
	fs.BoolVar(&opts.dryRun, "dry-run", false, "validate and preview only; write nothing")
	fs.StringVar(&opts.api, "api", opts.api, "core API base URL")
	fs.StringVar(&opts.who, "who", "", "history actor (default: list source or AKOM)")
	fs.StringVar(&opts.reason, "reason", "", "history reason (default: source + publication time + note)")
	rest := args
	for len(rest) > 0 {
		if err := fs.Parse(rest); err != nil {
			return opts, false
		}
		if fs.NArg() == 0 {
			break
		}
		if opts.file != "" {
			return opts, false // more than one file
		}
		opts.file = fs.Arg(0)
		rest = fs.Args()[1:]
	}
	return opts, opts.file != ""
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

// run executes the CLI and returns the exit code.
func run(args []string, stdout, stderr io.Writer, client *http.Client) int {
	opts, ok := parseArgs(args, stderr)
	if !ok {
		fmt.Fprintln(stderr, usage)
		return 2
	}
	if err := execute(opts, stdout, client); err != nil {
		fmt.Fprintf(stderr, "HATA: %s\n", err.Error())
		return 1
	}
	return 0
}
