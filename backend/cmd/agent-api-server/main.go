// Command agent-api-server is the Kış Kalkanı decision-agent service (port 3100).
// It answers natural-language questions by calling the core service's /ic/* tools.
//
//	agent-api-server               run the service
//	agent-api-server -healthcheck  exit 0 if the local service answers /health (Docker HEALTHCHECK)
package main

import (
	"context"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/tetha42/code-night/backend/internal/agent/service"
	"github.com/tetha42/code-night/backend/internal/buildinfo"
)

func main() {
	healthcheck := flag.Bool("healthcheck", false, "probe the local /health endpoint and exit")
	version := flag.Bool("version", false, "print build information and exit")
	flag.Parse()

	cfg := service.ConfigFromEnv(os.Getenv)
	switch {
	case *version:
		fmt.Println("agent-api-server", buildinfo.Version, buildinfo.Commit, buildinfo.Date)
	case *healthcheck:
		os.Exit(probe(cfg.Port))
	default:
		os.Exit(run(cfg))
	}
}

// probe is the Docker HEALTHCHECK: 0 = healthy.
func probe(port int) int {
	client := http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get("http://127.0.0.1:" + strconv.Itoa(port) + "/health")
	if err != nil {
		return 1
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}

func run(cfg service.Config) int {
	svc := service.New(service.Options{Config: cfg, WarmUp: true})
	ln, err := net.Listen("tcp", ":"+strconv.Itoa(cfg.Port))
	if err != nil {
		svc.Log.Event("baslatilamadi", map[string]any{"hata": err.Error()})
		return 1
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if err := svc.Serve(ctx, ln); err != nil {
		svc.Log.Event("baslatilamadi", map[string]any{"hata": err.Error()})
		return 1
	}
	return 0
}
