package flow

import (
	"context"

	"github.com/tetha42/code-night/backend/internal/agent/intent"
	"github.com/tetha42/code-night/backend/internal/agent/trace"
)

func refID(r *intent.Place) any {
	if r == nil {
		return nil
	}
	return r.ID
}

// summarizeInterpretation keeps log lines short.
func summarizeInterpretation(c Interpretation) trace.Fields {
	return trace.Fields{
		"niyet": c.Intent, "istenen_niyet": c.RequestedIntent, "saat": c.Hour, "kaynak": refID(c.Source),
		"arac": c.Vehicle, "yollar": nonNil(c.RoadIDs), "varsayimlar": len(c.Assumptions), "eksik": nonNil(c.Missing),
	}
}

// interpret runs the rule parser; with the LLM on, it asks the model too and uses its
// (list-validated) reading. Any model problem falls back to the rule result.
func (a *Agent) interpret(ctx context.Context, tr *trace.Trace, question string, ic Context) Interpretation {
	rule, _ := trace.Step(tr, "cozumleme", trace.Fields{"soru": question, "varsayilan_saat": ic.DefaultHour},
		func() (Interpretation, error) { return a.Language.Parse(question, ic), nil },
		func(c Interpretation) any { return summarizeInterpretation(c) })
	if a.LLM == nil {
		return rule
	}
	raw, err := trace.Step(tr, "yz_cozumleme", trace.Fields{"model": a.Model},
		func() (map[string]any, error) { return a.LLM.Interpret(ctx, question, ic) },
		func(m map[string]any) any { return trace.Fields{"ham": m} })
	if err != nil {
		return rule // the failed step is already logged (timeout, HTTP, bad JSON)
	}
	parsed, verr := a.Language.Validate(raw, ic)
	if verr != nil {
		tr.Note("yz_cozumleme_reddedildi", trace.Fields{"neden": verr.Error(), "kullanilan": "kural"})
		return rule
	}
	if parsed.Intent == "anlasilamadi" && rule.Intent != "anlasilamadi" {
		tr.Note("yz_cozumleme_reddedildi", trace.Fields{"neden": "yapay zeka anlaşılamadı dedi, kural anladı", "kullanilan": "kural"})
		return rule
	}
	if diff := a.Language.Diff(parsed, rule); len(diff) > 0 {
		tr.Note("cozumleme_farki", trace.Fields{"alanlar": diff, "kural": summarizeInterpretation(rule), "kullanilan": "yapay_zeka"})
	}
	return parsed
}
