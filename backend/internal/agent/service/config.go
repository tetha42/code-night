// Package service is the agent HTTP service (port 3100): composition of the core
// client, the last-known weather cache, the optional LLM client and the decision flow.
//
//	GET  /health        → {ok, servis, cekirdek, yapay_zeka, model?, son_hava}  (no key)
//	POST /sor           → {soru, cevap, rota, gerekce, hava_verisi, ...}        (key)
//	GET  /adimlar?son=  → recent step logs (in-memory ring buffer)              (key)
//	OPTIONS *           → 204 (CORS)
package service

import (
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/tetha42/code-night/backend/internal/agent/llm"
)

// Defaults.
const (
	DefaultPort     = 3100
	DefaultCoreURL  = "http://127.0.0.1:3000"
	DefaultKey      = "kis-kalkani-gelistirme-anahtari"
	DefaultDataDir  = "data/agent"
	KeyHeader       = "X-Servis-Anahtari"
	maxBodyBytes    = 16 * 1024
	maxQuestionLen  = 500
	coreTimeoutDflt = 5 * time.Second
)

// Config is the service configuration.
type Config struct {
	Port        int
	CoreURL     string
	Key         string
	DataDir     string
	LLM         llm.Settings
	CoreTimeout time.Duration
}

// ConfigFromEnv reads the fixed environment variables (with legacy fallbacks):
// PORT, CORE_URL (CEKIRDEK_URL), SERVICE_KEY (SERVIS_ANAHTARI), AGENT_DATA_DIR (AJAN_VERI),
// ANTHROPIC_API_KEY, AGENT_MODEL (AJAN_MODEL), ANTHROPIC_BASE_URL.
func ConfigFromEnv(get func(string) string) Config {
	first := func(names ...string) string {
		for _, n := range names {
			if v := strings.TrimSpace(get(n)); v != "" {
				return v
			}
		}
		return ""
	}
	cfg := Config{
		Port:        DefaultPort,
		CoreURL:     first("CORE_URL", "CEKIRDEK_URL"),
		Key:         first("SERVICE_KEY", "SERVIS_ANAHTARI"),
		DataDir:     first("AGENT_DATA_DIR", "AJAN_VERI"),
		LLM:         llm.SettingsFromEnv(get),
		CoreTimeout: coreTimeoutDflt,
	}
	if p, err := strconv.Atoi(first("PORT")); err == nil && p > 0 {
		cfg.Port = p
	}
	if cfg.CoreURL == "" {
		cfg.CoreURL = DefaultCoreURL
	}
	if cfg.Key == "" {
		cfg.Key = DefaultKey
	}
	if cfg.DataDir == "" {
		cfg.DataDir = DefaultDataDir
	}
	cfg.DataDir = filepath.Clean(cfg.DataDir)
	return cfg
}

// corsHeaders are sent on every answer.
func corsHeaders(h http.Header) {
	h.Set("Access-Control-Allow-Origin", "*")
	h.Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	h.Set("Access-Control-Allow-Headers", "Content-Type, "+KeyHeader)
	h.Set("Access-Control-Max-Age", "600")
}
