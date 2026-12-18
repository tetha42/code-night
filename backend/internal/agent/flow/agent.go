package flow

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/tetha42/code-night/backend/internal/agent/coreclient"
	"github.com/tetha42/code-night/backend/internal/agent/intent"
	"github.com/tetha42/code-night/backend/internal/agent/tools"
	"github.com/tetha42/code-night/backend/internal/agent/trace"
	"github.com/tetha42/code-night/backend/internal/agent/weathercache"
	"github.com/tetha42/code-night/backend/internal/model"
)

// Agent answers questions. Construct with New.
type Agent struct {
	Tools    *tools.Tools
	Language Language
	LLM      LLM // nil = rule-based + template only
	Model    string
	Log      *trace.Log
}

// New builds an Agent. Pass a nil model client to disable the AI path.
func New(t *tools.Tools, lang Language, model LLM, modelName string, log *trace.Log) *Agent {
	return &Agent{Tools: t, Language: lang, LLM: model, Model: modelName, Log: log}
}

// Response is the 200 body of POST /sor (JSON keys are the public contract).
type Response struct {
	Question       string               `json:"soru"`
	Answer         string               `json:"cevap"`
	Route          []string             `json:"rota"`
	Rationale      []string             `json:"gerekce"`
	WeatherData    string               `json:"hava_verisi"`
	Intent         string               `json:"niyet"`
	Interpretation InterpretationJSON   `json:"cozumleme"`
	Result         any                  `json:"sonuc"`
	WeatherStatus  *weathercache.Status `json:"hava_durumu"`
	Writer         string               `json:"gerekce_yazari"`
	Steps          []map[string]any     `json:"adimlar"`
	TraceID        string               `json:"izleme"`
	DurationMs     int64                `json:"sure_ms"`
}

// ErrorResponse is the body of core-failure answers.
type ErrorResponse struct {
	Error   ErrorBody        `json:"hata"`
	TraceID string           `json:"izleme"`
	Steps   []map[string]any `json:"adimlar"`
}

// ErrorBody is {"kod","mesaj"}.
type ErrorBody struct {
	Code    int    `json:"kod"`
	Message string `json:"mesaj"`
}

// InterpretationJSON is the `cozumleme` field of the answer.
type InterpretationJSON struct {
	Hour         *int          `json:"saat"`
	HourText     *string       `json:"saat_metni"`
	Source       *intent.Place `json:"kaynak"`
	Vehicle      string        `json:"arac"`
	Road         *string       `json:"yol"`
	Roads        []string      `json:"yollar"`
	WantedIntent *string       `json:"istenen_niyet"`
	Method       string        `json:"yontem"`
	Assumptions  []string      `json:"varsayimlar"`
	Missing      []string      `json:"eksik"`
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

// Ask runs the whole flow. It returns the HTTP status and the body to send.
func (a *Agent) Ask(ctx context.Context, req Request, traceID string) (int, any) {
	tr := a.Log.Start(traceID)
	start := time.Now()
	tr.Note("soru_alindi", trace.Fields{"soru": req.Question, "saat": req.Hour})

	ic, err := a.loadContext(ctx, tr, req.Hour)
	if err != nil {
		return a.coreFailure(err, tr)
	}
	c := a.interpret(ctx, tr, req.Question, ic)

	var engine any
	var weather *weathercache.Status
	if c.Intent != "anlasilamadi" && c.Hour != nil {
		w, _ := trace.Step(tr, "arac:hava_getir", trace.Fields{"saat": *c.Hour},
			func() (tools.WeatherResult, error) { return a.Tools.Provide(ctx, *c.Hour), nil },
			func(r tools.WeatherResult) any {
				out := trace.Fields{"sonuc": r.Status.Kind}
				if r.Err != nil {
					out["hata"] = r.Err.Error()
					var k trace.Kinded
					if errors.As(r.Err, &k) {
						out["hata_turu"] = k.Kind()
					}
				}
				return out
			})
		status := w.Status
		weather = &status
		switch status.Kind {
		case weathercache.StatusLastKnown:
			tr.Note("hava_son_bilinen", trace.Fields{"istenen_saat": *c.Hour, "veri_saati": status.DataHour, "alindi": status.Taken})
		case weathercache.StatusNone:
			tr.Note("hava_yok", trace.Fields{"istenen_saat": *c.Hour, "not": "önbellek boş; hava etkisi olmadan hesaplanacak"})
		}
		engine, err = a.callEngine(ctx, tr, c, w.Records)
		if err != nil {
			return a.coreFailure(err, tr)
		}
	}

	var statusValue weathercache.Status
	if weather != nil {
		statusValue = *weather
	}
	written, writer := a.compose(ctx, tr, req.Question, c, engine, statusValue)
	weatherText := "kullanılmadı (soru anlaşılamadı; motor çağrılmadı)"
	if weather != nil {
		weatherText = a.Language.WeatherLabel(statusValue)
	}
	elapsed := time.Since(start).Milliseconds()
	tr.Add("cevap", trace.Fields{
		"niyet": c.Intent, "rota": written.Route, "hava_verisi": weatherText, "gerekce_yazari": writer,
	}, time.Since(start))
	return http.StatusOK, Response{
		Question: req.Question, Answer: written.Text, Route: nonNil(written.Route), Rationale: nonNil(written.Rationale),
		WeatherData: weatherText, Intent: c.Intent,
		Interpretation: InterpretationJSON{
			Hour: c.Hour, HourText: c.HourText, Source: c.Source, Vehicle: c.Vehicle, Road: c.RoadID,
			Roads: nonNil(c.RoadIDs), WantedIntent: c.RequestedIntent, Method: c.Method,
			Assumptions: nonNil(c.Assumptions), Missing: nonNil(c.Missing),
		},
		Result: resultField(c.Intent, engine), WeatherStatus: weather, Writer: writer,
		Steps: tr.Steps(), TraceID: tr.ID, DurationMs: elapsed,
	}
}

// loadContext fetches settlements and roads in parallel.
func (a *Agent) loadContext(ctx context.Context, tr *trace.Trace, hour *int) (Context, error) {
	ic := Context{DefaultHour: hour}
	var wg sync.WaitGroup
	var errS, errR error
	wg.Add(2)
	go func() {
		defer wg.Done()
		ic.Settlements, errS = trace.Step(tr, "arac:yerlesimleri_getir", nil, func() ([]model.Settlement, error) {
			return a.Tools.Settlements(ctx)
		}, func(l []model.Settlement) any { return trace.Fields{"adet": len(l)} })
	}()
	go func() {
		defer wg.Done()
		ic.Roads, errR = trace.Step(tr, "arac:yollari_getir", nil, func() ([]model.Road, error) {
			return a.Tools.Roads(ctx)
		}, func(l []model.Road) any { return trace.Fields{"adet": len(l)} })
	}()
	wg.Wait()
	return ic, errors.Join(errS, errR)
}

// coreFailure maps a core error to the HTTP answer. Unreachable / 5xx → 503; key
// rejection and invalid answers → 502 (the agent is up, the problem is on the core).
func (a *Agent) coreFailure(err error, tr *trace.Trace) (int, any) {
	var ce *coreclient.Error
	status, message := http.StatusBadGateway, ""
	switch {
	case errors.As(err, &ce) && (ce.Unreachable() || ce.Kind() == coreclient.KindService):
		status = http.StatusServiceUnavailable
		message = fmt.Sprintf("Çekirdek servisine ulaşılamıyor; soru cevaplanamadı. (%s)", ce.Message)
	case errors.As(err, &ce) && ce.Kind() == coreclient.KindAuth:
		message = "Çekirdek servis anahtarını reddetti: SERVIS_ANAHTARI iki serviste aynı olmalı."
	case errors.As(err, &ce):
		message = "Çekirdek isteği başarısız: " + ce.Message
	default:
		message = "Çekirdek isteği başarısız: " + err.Error()
	}
	return status, ErrorResponse{Error: ErrorBody{Code: status, Message: message}, TraceID: tr.ID, Steps: tr.Steps()}
}
