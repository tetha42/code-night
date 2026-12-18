// Package llm is the agent's optional AI layer (requirements 3.2 / 3.3), talking to
// the Anthropic Messages API over plain net/http (no SDK).
//
// With ANTHROPIC_API_KEY set, two jobs go to the model: (a) turn a question into a
// structured request, (b) turn the engine's raw data into readable Turkish prose.
// Without a key, or on any failure, the caller falls back to the rule-based
// parser + template. The model never computes numbers or routes.
package llm

import (
	"net/http"
	"strconv"
	"strings"
	"time"
)

// Defaults and wire constants (identical to the legacy service).
const (
	DefaultModel   = "claude-opus-5-5"
	DefaultBaseURL = "https://api.anthropic.com"
	APIVersion     = "2026-10-21"
	DefaultTimeout = 8 * time.Second
)

// Settings are read from the environment.
type Settings struct {
	Enabled bool
	APIKey  string
	Model   string
	BaseURL string
	Timeout time.Duration
}

// SettingsFromEnv builds Settings. A blank key means disabled (compose passes "").
// Env: ANTHROPIC_API_KEY, AGENT_MODEL (legacy AJAN_MODEL), ANTHROPIC_BASE_URL,
// AGENT_LLM_TIMEOUT_MS (legacy AJAN_YZ_ZAMAN_ASIMI_MS).
func SettingsFromEnv(get func(string) string) Settings {
	first := func(names ...string) string {
		for _, n := range names {
			if v := strings.TrimSpace(get(n)); v != "" {
				return v
			}
		}
		return ""
	}
	s := Settings{
		APIKey:  strings.TrimSpace(get("ANTHROPIC_API_KEY")),
		Model:   first("AGENT_MODEL", "AJAN_MODEL"),
		BaseURL: strings.TrimRight(first("ANTHROPIC_BASE_URL"), "/"),
		Timeout: DefaultTimeout,
	}
	s.Enabled = s.APIKey != ""
	if s.Model == "" {
		s.Model = DefaultModel
	}
	if s.BaseURL == "" {
		s.BaseURL = DefaultBaseURL
	}
	if ms, err := strconv.Atoi(first("AGENT_LLM_TIMEOUT_MS", "AJAN_YZ_ZAMAN_ASIMI_MS")); err == nil && ms > 0 {
		s.Timeout = time.Duration(ms) * time.Millisecond
	}
	return s
}

// Client calls the Messages API.
type Client struct {
	Settings Settings
	HTTP     *http.Client
}

// NewClient builds a Client (HTTP may be nil).
func NewClient(s Settings, httpClient *http.Client) *Client {
	if httpClient == nil {
		httpClient = &http.Client{}
	}
	return &Client{Settings: s, HTTP: httpClient}
}
