package tools

import (
	"context"
	"fmt"
	"time"

	"github.com/tetha42/code-night/backend/internal/agent/coreclient"
	"github.com/tetha42/code-night/backend/internal/agent/weathercache"
)

var failureReason = map[string]string{
	coreclient.KindService:     "hava servisine ulaşılamadı",
	coreclient.KindConnection:  "hava servisine ulaşılamadı",
	coreclient.KindTimeout:     "hava servisi zamanında cevap vermedi",
	coreclient.KindBadResponse: "hava servisinden bozuk cevap geldi",
	coreclient.KindAuth:        "hava servisi anahtarı reddetti",
	coreclient.KindRequest:     "hava isteği reddedildi",
}

// WeatherResult is the outcome of Provide.
type WeatherResult struct {
	Status  weathercache.Status
	Records []weathercache.BodyRecord // nil → send JSON null (no weather effect)
	Err     error                     // live fetch failure, nil when fresh
}

// Provide gets live weather; failing that the last known; failing that nothing
// (legacy havaSagla). The core is always sent the weather in the request body.
func (t *Tools) Provide(ctx context.Context, hour int) WeatherResult {
	records, err := t.Weather(ctx, hour)
	if err == nil {
		return WeatherResult{Status: weathercache.Status{Kind: weathercache.StatusFresh}, Records: weathercache.ForBody(records)}
	}
	reason := "hava servisine ulaşılamadı"
	status := 0
	if ce, ok := err.(*coreclient.Error); ok {
		if r, known := failureReason[ce.Kind()]; known {
			reason = r
		}
		status = ce.Status
	}
	if status != 0 {
		reason += fmt.Sprintf(", HTTP %d", status)
	}
	if found, ok := t.Cache.Find(hour); ok {
		dataHour, asked := found.DataHour, hour
		return WeatherResult{
			Status: weathercache.Status{
				Kind: weathercache.StatusLastKnown, DataHour: &dataHour, RequestedHour: &asked,
				Taken: found.Taken, Reason: reason, Now: t.now().UnixMilli(),
			},
			Records: weathercache.ForBody(found.Records), Err: err,
		}
	}
	return WeatherResult{Status: weathercache.Status{Kind: weathercache.StatusNone, Reason: reason}, Err: err}
}

// WarmUp fetches all 24 hours once in the background. If the core is not ready it
// retries with growing waits (capped at maxWait); it never blocks startup.
// The returned stop function cancels it.
func (t *Tools) WarmUp(parent context.Context, log func(string, map[string]any), firstWait, maxWait time.Duration) (stop func()) {
	ctx, cancel := context.WithCancel(parent)
	done := make(chan struct{})
	go func() {
		defer close(done)
		wait := firstWait
		for attempt := 1; ; attempt++ {
			n, err := t.WeatherAll(ctx)
			if err == nil {
				log("hava_isitma", map[string]any{"durum": "tamam", "deneme": attempt, "kayit_sayisi": n})
				return
			}
			if ctx.Err() != nil {
				return
			}
			if attempt == 1 || attempt%10 == 0 {
				log("hava_isitma", map[string]any{"durum": "bekliyor", "deneme": attempt, "hata": err.Error(), "sonraki_ms": wait.Milliseconds()})
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(wait):
			}
			wait = min(wait*2, maxWait)
		}
	}()
	return func() { cancel(); <-done }
}
