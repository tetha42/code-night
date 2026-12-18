package llm

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"regexp"
	"strings"
)

// Failure kinds (legacy YzHatasi.tur); logged as hata_turu.
const (
	KindTimeout    = "zaman_asimi"
	KindConnection = "baglanti"
	KindHTTP       = "http"
	KindRefusal    = "ret"
	KindTruncated  = "kesik"
	KindBadJSON    = "bozuk_json"
)

// Error is a classified LLM failure.
type Error struct {
	kind    string
	Message string
	Status  int
}

func (e *Error) Error() string { return e.Message }

// Kind returns one of the Kind* constants.
func (e *Error) Kind() string { return e.kind }

func fail(kind, format string, args ...any) *Error {
	return &Error{kind: kind, Message: fmt.Sprintf(format, args...)}
}

// Usage is the token accounting of one call (informational, never logged).
type Usage struct {
	InputTokens  int `json:"input_tokens"`
	OutputTokens int `json:"output_tokens"`
}

type request struct {
	System   string
	User     string
	Schema   map[string]any
	MaxToken int
}

type apiResponse struct {
	Model      string `json:"model"`
	StopReason string `json:"stop_reason"`
	Content    []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	} `json:"content"`
	Usage *Usage `json:"usage"`
	Error *struct {
		Type string `json:"type"`
	} `json:"error"`
}

// send performs one Messages API call and returns the schema-conforming object.
func (c *Client) send(ctx context.Context, r request) (map[string]any, error) {
	s := c.Settings
	ctx, cancel := context.WithTimeout(ctx, s.Timeout)
	defer cancel()
	body, err := json.Marshal(map[string]any{
		"model":      s.Model,
		"max_tokens": r.MaxToken,
		"system":     r.System,
		"messages":   []map[string]any{{"role": "user", "content": r.User}},
		// Simple extraction job: low effort keeps it inside the time limit.
		"output_config": map[string]any{
			"effort": "low",
			"format": map[string]any{"type": "json_schema", "schema": r.Schema},
		},
	})
	if err != nil {
		return nil, fail(KindBadJSON, "Yapay zeka isteği kodlanamadı.")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.BaseURL+"/v1/messages", bytes.NewReader(body))
	if err != nil {
		return nil, fail(KindConnection, "Yapay zeka servisine ulaşılamadı.")
	}
	req.Header.Set("content-type", "application/json")
	req.Header.Set("x-api-key", s.APIKey)
	req.Header.Set("anthropic-version", APIVersion)

	resp, err := c.HTTP.Do(req)
	var raw []byte
	if err == nil {
		raw, err = io.ReadAll(resp.Body)
		resp.Body.Close()
	}
	if err != nil {
		var netErr net.Error
		if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
			return nil, fail(KindTimeout, "Yapay zeka %d ms içinde cevap vermedi.", s.Timeout.Milliseconds())
		}
		return nil, fail(KindConnection, "Yapay zeka servisine ulaşılamadı.")
	}
	var parsed apiResponse
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, &Error{kind: KindBadJSON, Status: resp.StatusCode,
			Message: fmt.Sprintf("Yapay zeka servisi JSON olmayan cevap verdi (HTTP %d).", resp.StatusCode)}
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		errType := "hata"
		if parsed.Error != nil && parsed.Error.Type != "" {
			errType = parsed.Error.Type
		}
		return nil, &Error{kind: KindHTTP, Status: resp.StatusCode,
			Message: fmt.Sprintf("Yapay zeka HTTP %d: %s", resp.StatusCode, errType)}
	}
	switch parsed.StopReason {
	case "refusal":
		return nil, fail(KindRefusal, "Yapay zeka isteği reddetti.")
	case "max_tokens":
		return nil, fail(KindTruncated, "Yapay zeka cevabı yarıda kesildi.")
	}
	var text strings.Builder
	for _, b := range parsed.Content {
		if b.Type == "text" {
			text.WriteString(b.Text)
		}
	}
	// Only a thinking block (or no content) leaves nothing to use.
	if strings.TrimSpace(text.String()) == "" {
		return nil, fail(KindBadJSON, "Yapay zeka boş cevap verdi.")
	}
	return ExtractJSON(text.String())
}

var (
	fenceStart = regexp.MustCompile("(?i)^```(?:json)?\\s*")
	fenceEnd   = regexp.MustCompile("```\\s*$")
)

// ExtractJSON parses a JSON object from model text (a code fence or surrounding prose is tolerated).
func ExtractJSON(text string) (map[string]any, error) {
	clean := fenceEnd.ReplaceAllString(fenceStart.ReplaceAllString(strings.TrimSpace(text), ""), "")
	var out map[string]any
	if err := json.Unmarshal([]byte(clean), &out); err == nil && out != nil {
		return out, nil
	}
	start, end := strings.Index(clean, "{"), strings.LastIndex(clean, "}")
	if start >= 0 && end > start {
		var inner map[string]any
		if err := json.Unmarshal([]byte(clean[start:end+1]), &inner); err == nil && inner != nil {
			return inner, nil
		}
	}
	return nil, fail(KindBadJSON, "Yapay zeka cevabı JSON olarak okunamadı.")
}
