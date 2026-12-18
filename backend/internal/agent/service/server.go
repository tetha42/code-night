package service

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/tetha42/code-night/backend/internal/agent/coreclient"
	"github.com/tetha42/code-night/backend/internal/agent/flow"
	"github.com/tetha42/code-night/backend/internal/agent/llm"
	"github.com/tetha42/code-night/backend/internal/agent/tools"
	"github.com/tetha42/code-night/backend/internal/agent/trace"
	"github.com/tetha42/code-night/backend/internal/agent/weathercache"
	"github.com/tetha42/code-night/backend/internal/httpkit"
)

// Options are the injectable parts of a Service (tests replace them).
type Options struct {
	Config
	Language   flow.Language // default: NewLanguage()
	LLMHTTP    *http.Client  // HTTP client for the Messages API
	CoreHTTP   *http.Client
	LogSink    func(line string) // step-log sink (default stdout)
	WarmUp     bool              // fetch all 24 hours in the background after Start
	WarmUpWait time.Duration     // first retry wait (default 1s)
}

// Service is the agent HTTP service.
type Service struct {
	cfg        Config
	Core       *coreclient.Client
	Cache      *weathercache.Cache
	Tools      *tools.Tools
	Log        *trace.Log
	Agent      *flow.Agent
	llmOn      bool
	llmModel   string
	warmUp     bool
	warmWait   time.Duration
	stopWarmUp func()
	loaded     int
}

// New wires the service.
func New(opt Options) *Service {
	cfg := opt.Config
	log := trace.New(trace.Options{Sink: opt.LogSink, Secrets: []string{cfg.Key, cfg.LLM.APIKey}})
	cache := weathercache.New(filepath.Join(cfg.DataDir, weathercache.FileName),
		weathercache.WithLog(func(n string, f map[string]any) { log.Event(n, f) }))
	timeout := cfg.CoreTimeout
	if timeout <= 0 {
		timeout = coreTimeoutDflt
	}
	core := coreclient.New(coreclient.Config{BaseURL: cfg.CoreURL, Key: cfg.Key, Timeout: timeout, HTTP: opt.CoreHTTP})
	tl := tools.New(core, cache, nil)
	lang := opt.Language
	if lang == nil {
		lang = flow.NewRuleLanguage()
	}
	var model flow.LLM
	if cfg.LLM.Enabled {
		model = llm.NewClient(cfg.LLM, opt.LLMHTTP)
	}
	wait := opt.WarmUpWait
	if wait <= 0 {
		wait = time.Second
	}
	return &Service{
		cfg: cfg, Core: core, Cache: cache, Tools: tl, Log: log,
		Agent: flow.New(tl, lang, model, cfg.LLM.Model, log),
		llmOn: cfg.LLM.Enabled, llmModel: cfg.LLM.Model, warmUp: opt.WarmUp, warmWait: wait,
	}
}

// Prepare loads the disk cache, warns about the development key and logs startup.
// Call once before serving; start the warm-up after the listener is up (StartWarmUp).
func (s *Service) Prepare() {
	s.loaded = s.Cache.Load()
	if s.cfg.Key == DefaultKey {
		s.Log.Event("uyari", trace.Fields{"mesaj": "SERVICE_KEY tanımlı değil; geliştirme anahtarı kullanılıyor (üretimde değiştirin)."})
	}
}

// StartWarmUp begins the background weather warm-up (no-op when disabled).
func (s *Service) StartWarmUp(ctx context.Context, port int) {
	ai := "kapali (kural + şablon)"
	if s.llmOn {
		ai = "acik (" + s.llmModel + ")"
	}
	s.Log.Event("baslangic", trace.Fields{
		"port": port, "cekirdek_url": s.cfg.CoreURL, "yapay_zeka": ai,
		"son_hava_diskten": s.loaded, "veri_klasoru": s.cfg.DataDir,
	})
	if s.warmUp {
		s.stopWarmUp = s.Tools.WarmUp(ctx, func(n string, f map[string]any) { s.Log.Event(n, f) }, s.warmWait, 30*time.Second)
	}
}

// Close stops background work.
func (s *Service) Close() {
	if s.stopWarmUp != nil {
		s.stopWarmUp()
	}
}

// Handler is the HTTP entry point.
func (s *Service) Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				id := randomID()
				s.Log.Event("beklenmeyen_hata", trace.Fields{"izleme_no": id, "hata": fmt.Sprint(rec)})
				s.writeError(w, http.StatusInternalServerError, fmt.Sprintf("Ajan içinde beklenmeyen hata (kayıt: %s).", id))
			}
		}()
		if err := s.route(w, r); err != nil {
			var he *httpkit.Error
			if errors.As(err, &he) {
				s.writeError(w, he.Status, he.Message)
				return
			}
			id := randomID()
			s.Log.Event("beklenmeyen_hata", trace.Fields{"izleme_no": id, "hata": err.Error()})
			s.writeError(w, http.StatusInternalServerError, fmt.Sprintf("Ajan içinde beklenmeyen hata (kayıt: %s).", id))
		}
	})
}

func randomID() string {
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func (s *Service) writeJSON(w http.ResponseWriter, status int, v any) {
	body, err := httpkit.MarshalJSON(v)
	if err != nil {
		s.writeError(w, http.StatusInternalServerError, "Ajan cevabı kodlanamadı.")
		return
	}
	corsHeaders(w.Header())
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

func (s *Service) writeError(w http.ResponseWriter, status int, message string) {
	s.writeJSON(w, status, map[string]any{"hata": map[string]any{"kod": status, "mesaj": message}})
}

func (s *Service) requireKey(r *http.Request) error {
	if !keyMatches(r.Header.Get(KeyHeader), s.cfg.Key) {
		return httpkit.NewError(http.StatusUnauthorized,
			"Servis anahtarı eksik ya da yanlış ("+KeyHeader+" başlığı). Tarayıcıdan çekirdeğin POST /api/ajan/sor ucunu kullanın.")
	}
	return nil
}

var traceIDPattern = regexp.MustCompile(`^[\w-]{1,40}$`)

func (s *Service) route(w http.ResponseWriter, r *http.Request) error {
	path := strings.TrimRight(r.URL.Path, "/")
	if path == "" {
		path = "/"
	}
	if r.Method == http.MethodOptions {
		corsHeaders(w.Header())
		w.WriteHeader(http.StatusNoContent)
		return nil
	}
	switch {
	case path == "/" && r.Method == http.MethodGet:
		s.writeJSON(w, http.StatusOK, indexBody())
	case path == "/health":
		if r.Method != http.MethodGet {
			return httpkit.NewError(http.StatusMethodNotAllowed, "/health yalnız GET kabul eder.")
		}
		s.writeJSON(w, http.StatusOK, s.health(r.Context()))
	case path == "/sor":
		if r.Method != http.MethodPost {
			return httpkit.NewError(http.StatusMethodNotAllowed, "/sor yalnız POST kabul eder.")
		}
		return s.handleAsk(w, r)
	case path == "/adimlar":
		if r.Method != http.MethodGet {
			return httpkit.NewError(http.StatusMethodNotAllowed, "/adimlar yalnız GET kabul eder.")
		}
		return s.handleSteps(w, r)
	default:
		return httpkit.NewError(http.StatusNotFound,
			fmt.Sprintf("Bulunamadı: %s %s. Uçlar: GET /health, POST /sor, GET /adimlar.", r.Method, path))
	}
	return nil
}

func (s *Service) handleAsk(w http.ResponseWriter, r *http.Request) error {
	if err := s.requireKey(r); err != nil {
		return err
	}
	raw, err := readBody(r)
	if err != nil {
		return err
	}
	req, err := parseAskBody(raw)
	if err != nil {
		return err
	}
	id := ""
	if h := r.Header.Get("X-Izleme"); traceIDPattern.MatchString(h) {
		id = h
	}
	status, body := s.Agent.Ask(r.Context(), req, id)
	s.writeJSON(w, status, body)
	return nil
}

func (s *Service) handleSteps(w http.ResponseWriter, r *http.Request) error {
	if err := s.requireKey(r); err != nil {
		return err
	}
	last := 50
	if q := r.URL.Query(); q.Has("son") {
		f, err := strconv.ParseFloat(strings.TrimSpace(q.Get("son")), 64)
		if q.Get("son") == "" {
			f, err = 0, nil
		}
		if err != nil || f != float64(int(f)) || f < 1 || f > 500 {
			return httpkit.NewError(http.StatusBadRequest, `"son" 1–500 arası tam sayı olmalı.`)
		}
		last = int(f)
	}
	steps := s.Log.Last(last)
	s.writeJSON(w, http.StatusOK, map[string]any{"adet": len(steps), "adimlar": steps})
	return nil
}

func indexBody() map[string]any {
	return map[string]any{
		"servis": "Kış Kalkanı karar ajanı",
		"uclar": map[string]any{
			"GET /health":         "sağlık (anahtarsız)",
			"POST /sor":           `{"soru": "...", "saat"?: 0-23} — ` + KeyHeader + " başlığı gerekir",
			"GET /adimlar?son=50": "son adım logları — " + KeyHeader + " başlığı gerekir",
		},
		"tarayicidan": "Çekirdek üzerinden: POST /api/ajan/sor (anahtarı çekirdek ekler)",
	}
}

type healthBody struct {
	OK       bool                  `json:"ok"`
	Service  string                `json:"servis"`
	Core     string                `json:"cekirdek"`
	AI       string                `json:"yapay_zeka"`
	Model    string                `json:"model,omitempty"`
	LastWeat *weathercache.Summary `json:"son_hava"`
}

func (s *Service) health(ctx context.Context) healthBody {
	h := healthBody{OK: true, Service: "ajan", Core: "erisilemiyor", AI: "kapali", LastWeat: s.Cache.Summary()}
	if s.Core.Healthy(ctx) {
		h.Core = "erisilebilir"
	}
	if s.llmOn {
		h.AI, h.Model = "acik", s.llmModel
	}
	return h
}
