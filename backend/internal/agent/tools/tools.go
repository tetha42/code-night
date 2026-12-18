// Package tools is the agent's tool layer (requirements 3.1 / 3.5). The agent never
// computes numbers: it calls the core's /ic/* endpoints as tools.
package tools

import (
	"context"
	"net/url"
	"strconv"
	"sync"
	"time"

	"github.com/tetha42/code-night/backend/internal/agent/coreclient"
	"github.com/tetha42/code-night/backend/internal/agent/weathercache"
	"github.com/tetha42/code-night/backend/internal/model"
)

const shortCacheTTL = time.Minute // settlements and roads rarely change

// Engine is a raw core answer (route / risk / villages), kept as decoded JSON so it
// passes through to the answer and the language model unchanged.
type Engine = map[string]any

// Tools wraps the core client and the last-known weather cache.
type Tools struct {
	Client *coreclient.Client
	Cache  *weathercache.Cache
	now    func() time.Time

	mu          sync.Mutex
	settlements cached[[]model.Settlement]
	roads       cached[[]model.Road]
}

type cached[T any] struct {
	at    time.Time
	value T
	ok    bool
}

// New builds the tool layer. now may be nil.
func New(client *coreclient.Client, cache *weathercache.Cache, now func() time.Time) *Tools {
	if now == nil {
		now = time.Now
	}
	return &Tools{Client: client, Cache: cache, now: now}
}

// Now returns the tool clock (shared with weather age labels).
func (t *Tools) Now() time.Time { return t.now() }

func fetchCached[T any](t *Tools, slot *cached[T], ctx context.Context, path string) (T, error) {
	t.mu.Lock()
	if slot.ok && t.now().Sub(slot.at) < shortCacheTTL {
		v := slot.value
		t.mu.Unlock()
		return v, nil
	}
	t.mu.Unlock()
	var v T
	if err := t.Client.Do(ctx, "GET", path, nil, &v); err != nil {
		return v, err
	}
	t.mu.Lock()
	*slot = cached[T]{at: t.now(), value: v, ok: true}
	t.mu.Unlock()
	return v, nil
}

// Settlements lists settlements (legacy yerlesimleri_getir; 60 s cache).
func (t *Tools) Settlements(ctx context.Context) ([]model.Settlement, error) {
	return fetchCached(t, &t.settlements, ctx, "/ic/yerlesimler")
}

// Roads lists roads (legacy yollari_getir; 60 s cache).
func (t *Tools) Roads(ctx context.Context) ([]model.Road, error) {
	return fetchCached(t, &t.roads, ctx, "/ic/yollar")
}

// ClearCache drops the short caches.
func (t *Tools) ClearCache() {
	t.mu.Lock()
	t.settlements, t.roads = cached[[]model.Settlement]{}, cached[[]model.Road]{}
	t.mu.Unlock()
}

type weatherAnswer struct {
	Records []weathercache.Record `json:"kayitlar"`
}

// Weather fetches live weather for one hour and stores it as last known (legacy hava_getir).
func (t *Tools) Weather(ctx context.Context, hour int) ([]weathercache.Record, error) {
	var ans weatherAnswer
	if err := t.Client.Do(ctx, "GET", "/ic/hava?saat="+url.QueryEscape(strconv.Itoa(hour)), nil, &ans); err != nil {
		return nil, err
	}
	t.Cache.Save(hour, ans.Records)
	return ans.Records, nil
}

// WeatherAll fetches all 24 hours at once (cache warm-up; legacy hava_hepsi).
func (t *Tools) WeatherAll(ctx context.Context) (int, error) {
	var ans weatherAnswer
	if err := t.Client.Do(ctx, "GET", "/ic/hava", nil, &ans); err != nil {
		return 0, err
	}
	t.Cache.SaveAll(ans.Records)
	return len(ans.Records), nil
}

// RouteInput is the body of POST /ic/rota. Weather nil → JSON null ("no weather effect").
type RouteInput struct {
	Source  string                    `json:"kaynak"`
	Vehicle string                    `json:"arac"`
	Hour    int                       `json:"saat"`
	Weather []weathercache.BodyRecord `json:"hava"`
}

// Route computes the safest route to a hospital.
func (t *Tools) Route(ctx context.Context, in RouteInput) (Engine, error) {
	var out Engine
	return out, t.Client.Do(ctx, "POST", "/ic/rota", in, &out)
}

// HourWeather is the body of POST /ic/risk.
type HourWeather struct {
	Hour    int                       `json:"saat"`
	Weather []weathercache.BodyRecord `json:"hava"`
}

// Risk computes the risk of every road.
func (t *Tools) Risk(ctx context.Context, in HourWeather) (Engine, error) {
	var out Engine
	return out, t.Client.Do(ctx, "POST", "/ic/risk", in, &out)
}

// VillagesInput is the body of POST /ic/koyler.
type VillagesInput struct {
	Vehicle string                    `json:"arac"`
	Hour    int                       `json:"saat"`
	Weather []weathercache.BodyRecord `json:"hava"`
}

// Villages computes which villages cannot reach any hospital.
func (t *Tools) Villages(ctx context.Context, in VillagesInput) (Engine, error) {
	var out Engine
	return out, t.Client.Do(ctx, "POST", "/ic/koyler", in, &out)
}
