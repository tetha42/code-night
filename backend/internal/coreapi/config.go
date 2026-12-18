// Package coreapi is the core HTTP service of Kış Kalkanı: roads, settlements,
// weather, risk, routing, closure import, internal agent endpoints (/ic/*), the
// agent proxy (/api/ajan/*), asset endpoints (/api/varliklar) and static files.
package coreapi

import (
	"strconv"
	"strings"
	"time"
)

// Defaults shared with the agent service.
const (
	DefaultServiceKey   = "kis-kalkani-gelistirme-anahtari"
	DefaultAgentURL     = "http://127.0.0.1:3100"
	DefaultAgentTimeout = 20 * time.Second
	DefaultPort         = "3000"
)

// Config is the runtime configuration of the core API.
type Config struct {
	Port         string
	ServiceKey   string        // shared secret for /ic/* and the agent proxy (X-Servis-Anahtari)
	AgentURL     string        // agent service base URL, no trailing slash
	AgentTimeout time.Duration // per-request timeout towards the agent service
	WeatherFault bool          // simulate a weather source outage (WEATHER_FAULT=1)
	WebRoot      string        // static frontend directory; empty = API only
	AccessLog    bool          // log every request
}

// ConfigFromEnv reads the fixed environment variables (with legacy Turkish fallbacks).
func ConfigFromEnv(getenv func(string) string) Config {
	pick := func(names ...string) string {
		for _, n := range names {
			if v := strings.TrimSpace(getenv(n)); v != "" {
				return v
			}
		}
		return ""
	}
	cfg := Config{
		Port:         orDefault(pick("PORT"), DefaultPort),
		ServiceKey:   orDefault(pick("SERVICE_KEY", "SERVIS_ANAHTARI"), DefaultServiceKey),
		AgentURL:     orDefault(pick("AGENT_URL", "AJAN_URL"), DefaultAgentURL),
		AgentTimeout: DefaultAgentTimeout,
		WeatherFault: isTruthy(pick("WEATHER_FAULT", "HAVA_ARIZA")),
		WebRoot:      pick("WEB_ROOT"),
		AccessLog:    true,
	}
	if ms, err := strconv.Atoi(pick("AGENT_TIMEOUT_MS")); err == nil && ms > 0 {
		cfg.AgentTimeout = time.Duration(ms) * time.Millisecond
	}
	return cfg.normalized()
}

func (c Config) normalized() Config {
	c.AgentURL = strings.TrimRight(c.AgentURL, "/")
	if c.AgentURL == "" {
		c.AgentURL = DefaultAgentURL
	}
	if c.ServiceKey == "" {
		c.ServiceKey = DefaultServiceKey
	}
	if c.AgentTimeout <= 0 {
		c.AgentTimeout = DefaultAgentTimeout
	}
	return c
}

// UsesDefaultServiceKey reports whether the development key is in use.
func (c Config) UsesDefaultServiceKey() bool { return c.ServiceKey == DefaultServiceKey }

func orDefault(v, def string) string {
	if v == "" {
		return def
	}
	return v
}

// isTruthy: legacy accepted only "1"; we also accept true/yes/on.
func isTruthy(v string) bool {
	switch strings.ToLower(v) {
	case "1", "true", "yes", "on":
		return true
	}
	return false
}
