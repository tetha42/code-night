// Package coreclient is the agent's HTTP client for the core service internal
// endpoints (/ic/*). It sends the shared X-Servis-Anahtari header, enforces a
// per-request timeout and classifies every failure (see Kind constants).
package coreclient

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"
)

// KeyHeader is the shared service key header sent to the core service.
const KeyHeader = "X-Servis-Anahtari"

// Failure kinds (legacy CekirdekHatasi.tur). They appear in step logs as hata_turu.
const (
	KindConnection  = "baglanti"    // core unreachable (down, no network)
	KindTimeout     = "zaman_asimi" // no answer within the time limit
	KindAuth        = "yetki"       // 401: key rejected
	KindRequest     = "istek"       // other 4xx: our request was invalid
	KindService     = "servis"      // 5xx, e.g. weather outage 503
	KindBadResponse = "bozuk_cevap" // answer was not JSON
)

// Error is a classified core-call failure.
type Error struct {
	kind    string
	Message string
	Status  int // HTTP status when the core answered, else 0
}

func (e *Error) Error() string { return e.Message }

// Kind returns one of the Kind* constants.
func (e *Error) Kind() string { return e.kind }

// Unreachable reports that the core could not be reached at all (agent answers 503).
func (e *Error) Unreachable() bool { return e.kind == KindConnection || e.kind == KindTimeout }

// Config configures a Client.
type Config struct {
	BaseURL string
	Key     string
	Timeout time.Duration // per request; default 5s
	HTTP    *http.Client  // optional (tests)
}

// Client calls the core service.
type Client struct {
	baseURL string
	key     string
	timeout time.Duration
	http    *http.Client
}

// New builds a Client.
func New(cfg Config) *Client {
	timeout := cfg.Timeout
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	httpClient := cfg.HTTP
	if httpClient == nil {
		httpClient = &http.Client{Transport: &http.Transport{
			MaxIdleConnsPerHost: 16, IdleConnTimeout: 60 * time.Second,
		}}
	}
	return &Client{baseURL: strings.TrimRight(cfg.BaseURL, "/"), key: cfg.Key, timeout: timeout, http: httpClient}
}

// BaseURL returns the configured core address.
func (c *Client) BaseURL() string { return c.baseURL }

// Timeout returns the per-request time limit.
func (c *Client) Timeout() time.Duration { return c.timeout }

// Do performs one JSON request and decodes the answer into out (may be nil).
// body is JSON-encoded when non-nil.
func (c *Client) Do(ctx context.Context, method, path string, body, out any) error {
	ctx, cancel := context.WithTimeout(ctx, c.timeout)
	defer cancel()

	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return &Error{kind: KindRequest, Message: fmt.Sprintf("İstek gövdesi kodlanamadı (%s).", path)}
		}
		reader = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, reader)
	if err != nil {
		return &Error{kind: KindConnection, Message: fmt.Sprintf("Çekirdek servisine ulaşılamıyor (%s).", path)}
	}
	req.Header.Set(KeyHeader, c.key)
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json; charset=utf-8")
	}

	resp, err := c.http.Do(req)
	var payload []byte
	if err == nil {
		payload, err = io.ReadAll(resp.Body)
		resp.Body.Close()
	}
	if err != nil {
		return c.classifyTransport(err, path)
	}

	var decoded any
	if len(bytes.TrimSpace(payload)) > 0 {
		if jsonErr := json.Unmarshal(payload, &decoded); jsonErr != nil {
			return &Error{kind: KindBadResponse, Status: resp.StatusCode,
				Message: fmt.Sprintf("Çekirdekten JSON olmayan cevap geldi (%s).", path)}
		}
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		if out == nil {
			return nil
		}
		if err := json.Unmarshal(payload, out); err != nil {
			return &Error{kind: KindBadResponse, Status: resp.StatusCode,
				Message: fmt.Sprintf("Çekirdekten beklenmeyen biçimde cevap geldi (%s).", path)}
		}
		return nil
	}
	message := errorMessage(decoded, resp.StatusCode)
	switch {
	case resp.StatusCode == http.StatusUnauthorized:
		return &Error{kind: KindAuth, Status: 401, Message: "Çekirdek anahtarı reddetti: " + message}
	case resp.StatusCode >= 500:
		return &Error{kind: KindService, Status: resp.StatusCode, Message: message}
	default:
		return &Error{kind: KindRequest, Status: resp.StatusCode, Message: message}
	}
}

func (c *Client) classifyTransport(err error, path string) error {
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
		return &Error{kind: KindTimeout,
			Message: fmt.Sprintf("Çekirdek %d ms içinde cevap vermedi (%s).", c.timeout.Milliseconds(), path)}
	}
	return &Error{kind: KindConnection, Message: fmt.Sprintf("Çekirdek servisine ulaşılamıyor (%s).", path)}
}

// errorMessage extracts {"hata":{"mesaj":...}} or falls back to "HTTP <status>".
func errorMessage(decoded any, status int) string {
	if m, ok := decoded.(map[string]any); ok {
		if h, ok := m["hata"].(map[string]any); ok {
			if msg, ok := h["mesaj"].(string); ok && msg != "" {
				return msg
			}
		}
	}
	return fmt.Sprintf("HTTP %d", status)
}

// Healthy reports whether the core answers GET /health (no key needed; short limit).
func (c *Client) Healthy(ctx context.Context) bool {
	ctx, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/health", nil)
	if err != nil {
		return false
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	return resp.StatusCode >= 200 && resp.StatusCode < 300
}
