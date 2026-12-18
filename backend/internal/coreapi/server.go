package coreapi

import (
	"log/slog"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"
	"sync/atomic"

	"github.com/tetha42/code-night/backend/internal/httpkit"
	"github.com/tetha42/code-night/backend/internal/objectstore"
	"github.com/tetha42/code-night/backend/internal/store"
)

// Deps are the collaborators of the core API.
type Deps struct {
	Repo    store.Repository
	Objects objectstore.Store // optional: without it /api/varliklar answers 503 and closures are not archived
	Logger  *slog.Logger      // optional
}

// Server is the core HTTP service. Create with New; serve Handler().
type Server struct {
	cfg      Config
	repo     store.Repository
	objects  objectstore.Store
	log      *slog.Logger
	agent    *http.Client
	router   *httpkit.Router
	fault    atomic.Bool // weather source outage simulation (per server instance)
	root     string      // WEB_ROOT (absolute) or ""
	realRoot string      // root with symlinks resolved
}

// New wires the router. Static serving is enabled when cfg.WebRoot exists.
func New(cfg Config, deps Deps) *Server {
	s := &Server{cfg: cfg.normalized(), repo: deps.Repo, objects: deps.Objects, log: deps.Logger,
		agent: newAgentClient(), router: httpkit.NewRouter()}
	if s.log == nil {
		s.log = slog.New(slog.NewTextHandler(discardWriter{}, nil))
	}
	s.fault.Store(cfg.WeatherFault)
	if cfg.WebRoot != "" {
		if abs, err := filepath.Abs(cfg.WebRoot); err == nil {
			s.root = abs
			s.realRoot = abs
			if real, err := filepath.EvalSymlinks(abs); err == nil {
				s.realRoot = real
			}
		}
	}
	s.registerRoutes()
	return s
}

type discardWriter struct{}

func (discardWriter) Write(p []byte) (int, error) { return len(p), nil }

var (
	weatherAlias = regexp.MustCompile(`^/hava/?$`)
	healthPath   = regexp.MustCompile(`^/health/?$`)
)

// isAPIPath: these are API (never static) paths, like legacy server.js.
func isAPIPath(p string) bool {
	return p == "/api" || strings.HasPrefix(p, "/api/") || weatherAlias.MatchString(p) ||
		isInternalPath(NormalizePathForCheck(p)) || healthPath.MatchString(p)
}

// NormalizePathForCheck drops trailing slashes (exported for tests of path classification).
func NormalizePathForCheck(p string) string { return httpkit.NormalizePath(p) }

// Handler returns the full http.Handler: recover → access log → CORS preflight → API or static.
func (s *Server) Handler() http.Handler {
	dispatch := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if isAPIPath(r.URL.Path) {
			s.router.Serve(w, r, httpkit.NormalizePath(r.URL.EscapedPath()))
			return
		}
		s.serveStatic(w, r)
	})
	var h http.Handler = httpkit.Preflight(dispatch)
	if s.cfg.AccessLog {
		h = httpkit.AccessLog(s.log, func(p string) bool { return healthPath.MatchString(p) }, h)
	}
	return httpkit.Recover(s.log, h)
}

// WeatherFault reports the current weather-outage simulation flag.
func (s *Server) WeatherFault() bool { return s.fault.Load() }
