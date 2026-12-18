package flow

import (
	"context"
	"fmt"
	"sync"

	"github.com/tetha42/code-night/backend/internal/agent/tools"
	"github.com/tetha42/code-night/backend/internal/agent/trace"
	"github.com/tetha42/code-night/backend/internal/agent/weathercache"
)

type obj = map[string]any

func asMap(v any) obj { m, _ := v.(map[string]any); return m }

func asList(v any) []any { l, _ := v.([]any); return l }

func weatherInput(w []weathercache.BodyRecord) string {
	if w == nil {
		return "null (hava etkisi yok)"
	}
	return fmt.Sprintf("%d ilçe kaydı", len(w))
}

// --- short log summaries (raw engine answers are never logged) ---

func routeSummary(r tools.Engine) any {
	var blockers []string
	for _, e := range asList(asMap(r["gerekce_verisi"])["engeller"]) {
		em := asMap(e)
		blockers = append(blockers, fmt.Sprintf("%v:%v", em["id"], em["durum"]))
	}
	var target any
	if t := asMap(r["hedef"]); t != nil {
		target = t["id"]
	}
	return trace.Fields{
		"ulasilabilir": r["ulasilabilir"], "hedef": target, "maliyet": r["maliyet"],
		"toplam_km": r["toplam_km"], "yollar": r["yollar"], "engeller": nonNil(blockers),
	}
}

func riskSummary(r tools.Engine) any {
	return trace.Fields{"sayilar": r["sayilar"], "hava_kullanildi": r["hava_kullanildi"]}
}

func unreachableIDs(villages tools.Engine) []string {
	ids := []string{}
	for _, k := range asList(villages["koyler"]) {
		km := asMap(k)
		if km["ulasilabilir"] != true {
			ids = append(ids, fmt.Sprint(km["id"]))
		}
	}
	return ids
}

func villagesSummary(r tools.Engine) any {
	return trace.Fields{"ozet": r["ozet"], "ulasilamayan": unreachableIDs(r)}
}

// callEngine calls the core by intent. Weather always goes in the body (array or null).
// Returns the raw answer: route; {koyler, risk}; or risk.
func (a *Agent) callEngine(ctx context.Context, tr *trace.Trace, c Interpretation, w []weathercache.BodyRecord) (any, error) {
	hour := *c.Hour
	common := trace.Fields{"saat": hour, "hava": weatherInput(w)}
	with := func(extra trace.Fields) trace.Fields {
		out := trace.Fields{}
		for k, v := range extra {
			out[k] = v
		}
		for k, v := range common {
			out[k] = v
		}
		return out
	}
	switch c.Intent {
	case "rota":
		if c.Source == nil {
			return nil, fmt.Errorf("rota için çıkış yeri yok")
		}
		return trace.Step(tr, "arac:rota_hesapla", with(trace.Fields{"kaynak": c.Source.ID, "arac": c.Vehicle}),
			func() (tools.Engine, error) {
				return a.Tools.Route(ctx, tools.RouteInput{Source: c.Source.ID, Vehicle: c.Vehicle, Hour: hour, Weather: w})
			}, routeSummary)
	case "ulasilamayan_koyler":
		var (
			wg                sync.WaitGroup
			villages, risk    tools.Engine
			errVillages, errR error
		)
		wg.Add(2)
		go func() {
			defer wg.Done()
			villages, errVillages = trace.Step(tr, "arac:koyleri_getir", with(trace.Fields{"arac": c.Vehicle}),
				func() (tools.Engine, error) {
					return a.Tools.Villages(ctx, tools.VillagesInput{Vehicle: c.Vehicle, Hour: hour, Weather: w})
				}, villagesSummary)
		}()
		go func() {
			defer wg.Done()
			risk, errR = trace.Step(tr, "arac:risk_getir", common,
				func() (tools.Engine, error) { return a.Tools.Risk(ctx, tools.HourWeather{Hour: hour, Weather: w}) }, riskSummary)
		}()
		wg.Wait()
		if errVillages != nil {
			return nil, errVillages
		}
		if errR != nil {
			return nil, errR
		}
		return obj{"koyler": villages, "risk": risk}, nil
	default:
		return trace.Step(tr, "arac:risk_getir", common,
			func() (tools.Engine, error) { return a.Tools.Risk(ctx, tools.HourWeather{Hour: hour, Weather: w}) }, riskSummary)
	}
}

// resultField is the raw engine numbers in the answer's `sonuc` field.
func resultField(intent string, engine any) any {
	m := asMap(engine)
	if m == nil {
		return nil
	}
	switch intent {
	case "rota":
		var target any
		if t := asMap(m["hedef"]); t != nil {
			target = obj{"id": t["id"], "ad": t["ad"]}
		}
		steps := m["adimlar"]
		if steps == nil {
			steps = []any{}
		}
		return obj{
			"ulasilabilir": m["ulasilabilir"], "hedef": target, "maliyet": m["maliyet"],
			"toplam_km": m["toplam_km"], "adimlar": steps,
		}
	case "ulasilamayan_koyler":
		villages := asMap(m["koyler"])
		return obj{"ozet": villages["ozet"], "ulasilamayan": unreachableIDs(villages)}
	}
	roads := []any{}
	for _, y := range asList(m["yollar"]) {
		ym := asMap(y)
		roads = append(roads, obj{"id": ym["id"], "durum": ym["durum"], "skor": ym["skor"]})
	}
	return obj{"sayilar": m["sayilar"], "yollar": roads}
}
