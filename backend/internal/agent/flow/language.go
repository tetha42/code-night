package flow

import (
	"encoding/json"

	"github.com/tetha42/code-night/backend/internal/agent/intent"
	"github.com/tetha42/code-night/backend/internal/agent/language"
	"github.com/tetha42/code-night/backend/internal/agent/rationale"
	"github.com/tetha42/code-night/backend/internal/agent/weathercache"
)

// ruleLanguage implements Language with the rule-based Turkish packages.
type ruleLanguage struct{}

// NewRuleLanguage returns the production Language (intent + rationale packages).
func NewRuleLanguage() Language { return ruleLanguage{} }

func intentContext(c Context) intent.Context {
	ic := intent.Context{DefaultHour: c.DefaultHour}
	for _, s := range c.Settlements {
		ic.Settlements = append(ic.Settlements, language.Settlement{
			ID: s.ID, Name: s.Name, District: s.District, Kind: s.Kind, Hospital: s.HasHospital,
		})
	}
	for _, r := range c.Roads {
		ic.Roads = append(ic.Roads, intent.Road{ID: r.ID, Start: r.Start, End: r.End})
	}
	return ic
}

func (ruleLanguage) Parse(question string, c Context) Interpretation {
	return intent.Resolve(question, intentContext(c))
}

func (ruleLanguage) Validate(raw map[string]any, c Context) (Interpretation, error) {
	return intent.BuildFromModel(raw, intentContext(c))
}

func (ruleLanguage) Diff(a, b Interpretation) []string { return intent.Diff(&a, &b) }

func weatherState(w weathercache.Status) *rationale.WeatherState {
	ws := &rationale.WeatherState{
		Kind: w.Kind, DataHour: w.DataHour, RequestedHour: w.RequestedHour, ReceivedAt: w.Taken, Reason: w.Reason,
	}
	if w.Now != 0 {
		now := w.Now
		ws.NowMillis = &now
	}
	return ws
}

func (ruleLanguage) Compose(i Interpretation, engine any, w weathercache.Status) Answer {
	var e rationale.Engine
	if engine != nil {
		if raw, err := json.Marshal(engine); err == nil {
			if decoded, err := rationale.EngineFromJSON(i.Intent, raw); err == nil {
				e = decoded
			}
		}
	}
	return rationale.WriteAnswer(i, e, weatherState(w))
}

func (ruleLanguage) Audit(texts []string, engine any, question string) NumberCheck {
	if engine == nil {
		engine = map[string]any{}
	}
	return rationale.CheckNumbers(texts, engine, question)
}

func (ruleLanguage) WeatherLabel(w weathercache.Status) string {
	return rationale.WeatherText(weatherState(w))
}

func (ruleLanguage) WeatherLine(w weathercache.Status) string {
	return rationale.WeatherLine(weatherState(w))
}
