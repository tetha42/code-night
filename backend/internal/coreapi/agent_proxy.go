package coreapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"time"

	"github.com/tetha42/code-night/backend/internal/httpkit"
)

// maxAgentResponseBytes protects memory: larger agent answers become 502.
const maxAgentResponseBytes = 2 * 1024 * 1024

func newAgentClient() *http.Client {
	return &http.Client{
		// never follow redirects: the service key must not travel to another address
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

// forwardToAgent calls the agent service with the shared key and returns its status
// and JSON body unchanged. Unreachable / timeout / redirect / oversized / non-JSON → 502.
func (s *Server) forwardToAgent(ctx context.Context, method, path string, body []byte) (*httpkit.RawResponse, error) {
	ctx, cancel := context.WithTimeout(ctx, s.cfg.AgentTimeout)
	defer cancel()
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, s.cfg.AgentURL+path, reader)
	if err != nil {
		return nil, httpkit.NewError(http.StatusBadGateway, "Ajan servisine ulaşılamıyor.")
	}
	req.Header.Set(ServiceKeyHeader, s.cfg.ServiceKey)
	if body != nil {
		req.Header.Set("Content-Type", "application/json; charset=utf-8")
	}
	resp, err := s.agent.Do(req)
	if err != nil {
		return nil, agentFailure(ctx, s.cfg.AgentTimeout)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 && resp.StatusCode < 400 {
		return nil, httpkit.NewError(http.StatusBadGateway, "Ajan servisine ulaşılamıyor.")
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxAgentResponseBytes+1))
	if err != nil {
		return nil, agentFailure(ctx, s.cfg.AgentTimeout)
	}
	if len(data) > maxAgentResponseBytes {
		return nil, httpkit.NewError(http.StatusBadGateway, "Ajan servisine ulaşılamıyor.")
	}
	if !json.Valid(data) {
		return nil, httpkit.NewError(http.StatusBadGateway, "Ajan servisinden JSON olmayan bir cevap geldi.")
	}
	return &httpkit.RawResponse{
		Status:  resp.StatusCode,
		Headers: map[string]string{"Content-Type": "application/json; charset=utf-8"},
		Body:    data,
	}, nil
}

func agentFailure(ctx context.Context, timeout time.Duration) error {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		secs := int(timeout.Seconds() + 0.5)
		return httpkit.NewError(http.StatusBadGateway, fmt.Sprintf("Ajan servisi %d sn içinde cevap vermedi.", secs))
	}
	return httpkit.NewError(http.StatusBadGateway, "Ajan servisine ulaşılamıyor.")
}

// POST /api/ajan/sor → agent POST /sor (body unchanged)
func (s *Server) agentAsk(c *httpkit.Ctx) (any, error) {
	body, err := httpkit.ReadBody(c.R)
	if err != nil {
		return nil, err
	}
	return s.forwardToAgent(c.R.Context(), http.MethodPost, "/sor", []byte(body))
}

// GET /api/ajan/durum → agent GET /health
func (s *Server) agentStatus(c *httpkit.Ctx) (any, error) {
	return s.forwardToAgent(c.R.Context(), http.MethodGet, "/health", nil)
}

// GET /api/ajan/adimlar?son=50 → agent GET /adimlar (query unchanged)
func (s *Server) agentSteps(c *httpkit.Ctx) (any, error) {
	path := "/adimlar"
	if q := url.Values(c.Query).Encode(); q != "" {
		path += "?" + q
	}
	return s.forwardToAgent(c.R.Context(), http.MethodGet, path, nil)
}
