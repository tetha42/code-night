package flow

import (
	"context"

	"github.com/tetha42/code-night/backend/internal/agent/llm"
	"github.com/tetha42/code-night/backend/internal/agent/trace"
	"github.com/tetha42/code-night/backend/internal/agent/weathercache"
)

// Writers named in the answer's gerekce_yazari.
const (
	WriterTemplate = "sablon"
	WriterAI       = "yapay_zeka"
)

// compose always writes the template; with the LLM on, the model's text replaces it
// only if every number and id in it exists in the engine data (requirement 3.3).
func (a *Agent) compose(ctx context.Context, tr *trace.Trace, question string, c Interpretation, engine any, w weathercache.Status) (Answer, string) {
	template, _ := trace.Step(tr, "gerekce_yazimi", trace.Fields{"yazar": WriterTemplate},
		func() (Answer, error) { return a.Language.Compose(c, engine, w), nil },
		func(t Answer) any { return trace.Fields{"satir": len(t.Rationale)} })

	chosen, writer := template, WriterTemplate
	if a.LLM != nil && engine != nil {
		extra := []string{}
		if line := a.Language.WeatherLine(w); line != "" {
			extra = append(extra, line)
		}
		for _, v := range c.Assumptions {
			extra = append(extra, "Varsayım: "+v)
		}
		if text, ok := a.aiText(ctx, tr, question, c, engine, template); ok {
			chosen = Answer{Text: text.Answer, Route: template.Route, Rationale: append(append([]string{}, text.Lines...), extra...)}
			writer = WriterAI
		}
	}
	if writer == WriterTemplate && engine != nil {
		// the template is audited too: it must not invent numbers either
		_, _ = trace.Step(tr, "sayi_denetimi", trace.Fields{"yazar": WriterTemplate},
			func() (NumberCheck, error) {
				return a.Language.Audit(append([]string{template.Text}, template.Rationale...), engine, question), nil
			}, func(n NumberCheck) any { return n })
	}
	return chosen, writer
}

// aiText asks the model for the prose and audits it. ok=false → keep the template.
func (a *Agent) aiText(ctx context.Context, tr *trace.Trace, question string, c Interpretation, engine any, template Answer) (llm.Text, bool) {
	input := llm.RationaleInput{
		Question: question, Intent: c.Intent, RoadIDs: c.RoadIDs, Engine: llm.EngineSummary(c.Intent, engine),
		Template: llm.Draft{Answer: template.Text, Lines: template.Rationale},
	}
	text, err := trace.Step(tr, "yz_gerekce", trace.Fields{"model": a.Model},
		func() (llm.Text, error) { return a.LLM.Rationale(ctx, input) },
		func(t llm.Text) any { return trace.Fields{"cevap": t.Answer, "satir": len(t.Lines)} })
	if err != nil {
		tr.Note("sablona_donuldu", trace.Fields{"neden": "yapay zeka gerekçesi alınamadı"})
		return llm.Text{}, false
	}
	check, _ := trace.Step(tr, "sayi_denetimi", trace.Fields{"yazar": WriterAI},
		func() (NumberCheck, error) {
			return a.Language.Audit(append([]string{text.Answer}, text.Lines...), engine, question), nil
		}, func(n NumberCheck) any { return n })
	if !check.Valid {
		tr.Note("sablona_donuldu", trace.Fields{
			"neden": "yapay zeka metninde motor verisinde olmayan değer", "yabanci": check.Foreign,
		})
		return llm.Text{}, false
	}
	return text, true
}
