// Package flow is the agent's decision flow (requirements 3.2–3.5). One question goes
// through: tools (settlements/roads) → interpretation (rules, optionally the LLM) →
// weather (live / last known / none) → engine call (route, risk or villages) →
// answer text (template, optionally LLM) → number audit → answer.
// Numbers (cost, km, score, status) come ONLY from the core engine.
package flow

import (
	"context"

	"github.com/tetha42/code-night/backend/internal/agent/intent"
	"github.com/tetha42/code-night/backend/internal/agent/llm"
	"github.com/tetha42/code-night/backend/internal/agent/rationale"
	"github.com/tetha42/code-night/backend/internal/agent/weathercache"
)

// Context is the knowledge shared by the parser and the LLM: lists plus the UI hour.
type Context = llm.InterpretContext

// Interpretation is a question turned into a structured request (legacy cozumleme).
type Interpretation = intent.Resolution

// Answer is the written reply: sentence (Text), route ids, justification lines.
type Answer = rationale.Answer

// NumberCheck is the result of the number audit (legacy sayiDenetimi).
type NumberCheck = rationale.NumberCheck

// Language is the rule-based Turkish layer (packages intent / rationale / language).
// The flow depends on this narrow interface only.
type Language interface {
	// Parse is the rule-based question parser (always available).
	Parse(question string, c Context) Interpretation
	// Validate checks a raw LLM object against the lists; error text = rejection reason.
	Validate(raw map[string]any, c Context) (Interpretation, error)
	// Diff lists the fields on which two interpretations disagree.
	Diff(a, b Interpretation) []string
	// Compose writes the template answer (including weather and assumption lines).
	Compose(i Interpretation, engine any, w weathercache.Status) Answer
	// Audit checks texts against the engine data (+ the question's own numbers).
	Audit(texts []string, engine any, question string) NumberCheck
	// WeatherLabel is the `hava_verisi` text ("güncel", "son bilinen (...)", "yok (...)").
	WeatherLabel(w weathercache.Status) string
	// WeatherLine is the extra rationale line for non-fresh weather ("" when fresh).
	WeatherLine(w weathercache.Status) string
}

// LLM is the optional model layer (implemented by llm.Client).
type LLM interface {
	Interpret(ctx context.Context, question string, c llm.InterpretContext) (map[string]any, error)
	Rationale(ctx context.Context, in llm.RationaleInput) (llm.Text, error)
}

// Request is a validated /sor body.
type Request struct {
	Question string
	Hour     *int // optional UI hour
}
