package coreapi

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/tetha42/code-night/backend/internal/model"
	"github.com/tetha42/code-night/backend/internal/objectstore"
	"github.com/tetha42/code-night/backend/internal/store"
)

// fakeRepo is an in-memory store.Repository; unimplemented methods panic via the nil embed.
type fakeRepo struct {
	store.Repository
	mu          sync.Mutex
	settlements []model.Settlement
	roads       []model.Road
	history     []model.HistoryEntry
}

func newFakeRepo() *fakeRepo {
	pop := func(n int) *int { return &n }
	return &fakeRepo{
		settlements: []model.Settlement{
			{ID: "K01", Name: "Tatvan", District: "Tatvan", Kind: model.KindCenter, HasHospital: true},
			{ID: "K02", Name: "Köy İki", District: "Tatvan", Kind: model.KindVillage, Population: pop(120)},
			{ID: "K03", Name: "Köy Üç", District: "Tatvan", Kind: model.KindVillage, Population: pop(80)},
		},
		roads: []model.Road{
			{ID: "Y01", Start: "K01", End: "K02", StartName: "Tatvan", EndName: "Köy İki", LengthKm: 10, Type: "asfalt", WeatherRegion: "Tatvan", Status: "acik"},
			{ID: "Y02", Start: "K02", End: "K03", StartName: "Köy İki", EndName: "Köy Üç", LengthKm: 5, Type: "toprak", WeatherRegion: "Tatvan", Status: "acik"},
		},
	}
}

func (f *fakeRepo) Meta(context.Context) (model.Meta, error) {
	return model.Meta{Districts: []string{"Tatvan"}, WeatherRegions: []string{"Tatvan"}}, nil
}
func (f *fakeRepo) ListSettlements(context.Context, store.SettlementFilter) ([]model.Settlement, error) {
	return f.settlements, nil
}
func (f *fakeRepo) ListRoads(_ context.Context, fl store.RoadFilter) ([]model.Road, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := []model.Road{}
	for _, r := range f.roads {
		if fl.Status == "" || fl.Status == r.Status {
			out = append(out, r)
		}
	}
	return out, nil
}
func (f *fakeRepo) GetRoad(_ context.Context, id string) (model.Road, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, r := range f.roads {
		if r.ID == id {
			return r, nil
		}
	}
	return model.Road{}, store.ErrNotFound
}
func (f *fakeRepo) GetSettlement(_ context.Context, id string) (model.Settlement, error) {
	for _, s := range f.settlements {
		if s.ID == id {
			return s, nil
		}
	}
	return model.Settlement{}, store.ErrNotFound
}
func (f *fakeRepo) UnknownRoadIDs(ctx context.Context, ids []string) ([]string, error) {
	out := []string{}
	for _, id := range ids {
		if _, err := f.GetRoad(ctx, id); err != nil {
			out = append(out, id)
		}
	}
	return out, nil
}
func (f *fakeRepo) UpdateRoadStatus(_ context.Context, id string, c model.StatusChange) (model.StatusUpdateResult, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for i := range f.roads {
		if f.roads[i].ID == id {
			h := model.HistoryEntry{ID: int64(len(f.history) + 1), RoadID: id, Who: c.Who, OldStatus: f.roads[i].Status, NewStatus: c.Status, Reason: c.Reason}
			f.roads[i].Status = c.Status
			f.history = append(f.history, h)
			return model.StatusUpdateResult{Road: f.roads[i], History: h}, nil
		}
	}
	return model.StatusUpdateResult{}, store.ErrNotFound
}
func (f *fakeRepo) ApplyClosures(ctx context.Context, ids []string, c model.StatusChange) (store.BulkStatusResult, error) {
	if unknown, _ := f.UnknownRoadIDs(ctx, ids); len(unknown) > 0 {
		return store.BulkStatusResult{}, &store.UnknownRoadsError{IDs: unknown}
	}
	res := store.BulkStatusResult{When: "2026-12-17T19:45:00.000Z", Status: "kapali", Who: c.Who, Reason: c.Reason}
	for _, id := range ids {
		r, _ := f.GetRoad(ctx, id)
		if r.Status == "kapali" {
			res.Skipped = append(res.Skipped, store.BulkSkip{RoadID: id, Reason: `zaten "kapali" durumunda`})
			continue
		}
		up, _ := f.UpdateRoadStatus(ctx, id, model.StatusChange{Status: "kapali", Who: c.Who, Reason: c.Reason})
		res.Changed = append(res.Changed, store.BulkChange{RoadID: id, OldStatus: r.Status, NewStatus: "kapali", HistoryID: up.History.ID})
	}
	res.ChangedCount, res.SkippedCount = len(res.Changed), len(res.Skipped)
	return res, nil
}

// memStore is an in-memory objectstore.Store.
type memStore struct {
	mu   sync.Mutex
	data map[string][]byte
	fail bool
}

func newMemStore() *memStore { return &memStore{data: map[string][]byte{}} }

func (m *memStore) Put(_ context.Context, key string, r io.Reader, _ int64, _ string) (objectstore.ObjectInfo, error) {
	if m.fail {
		return objectstore.ObjectInfo{}, objectstore.ErrReadOnly
	}
	b, _ := io.ReadAll(r)
	m.mu.Lock()
	m.data[key] = b
	m.mu.Unlock()
	return objectstore.ObjectInfo{Key: key, Size: int64(len(b))}, nil
}
func (m *memStore) Get(_ context.Context, key string) (io.ReadCloser, objectstore.ObjectInfo, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.data[key]
	if !ok {
		return nil, objectstore.ObjectInfo{}, objectstore.ErrNotFound
	}
	return io.NopCloser(bytes.NewReader(b)), objectstore.ObjectInfo{Key: key, Size: int64(len(b)),
		ContentType: "application/json", ETag: "abc123", LastModified: time.Unix(1700000000, 0)}, nil
}
func (m *memStore) Stat(ctx context.Context, key string) (objectstore.ObjectInfo, error) {
	rc, info, err := m.Get(ctx, key)
	if err == nil {
		rc.Close()
	}
	return info, err
}
func (m *memStore) List(_ context.Context, prefix string) ([]objectstore.ObjectInfo, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := []objectstore.ObjectInfo{}
	for k, v := range m.data {
		if strings.HasPrefix(k, prefix) {
			out = append(out, objectstore.ObjectInfo{Key: k, Size: int64(len(v)), ETag: "abc123"})
		}
	}
	return out, nil
}
func (m *memStore) EnsureBucket(context.Context) error { return nil }
func (m *memStore) Ping(context.Context) error         { return nil }

type testEnv struct {
	srv     *Server
	repo    *fakeRepo
	objects *memStore
	handler http.Handler
}

func newEnv(t *testing.T, mutate func(*Config)) *testEnv {
	t.Helper()
	cfg := Config{ServiceKey: "gizli", AgentURL: "http://127.0.0.1:1", AgentTimeout: 500 * time.Millisecond}
	if mutate != nil {
		mutate(&cfg)
	}
	env := &testEnv{repo: newFakeRepo(), objects: newMemStore()}
	env.srv = New(cfg, Deps{Repo: env.repo, Objects: env.objects})
	env.handler = env.srv.Handler()
	return env
}

func (e *testEnv) do(method, target, body string, headers ...string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	rec := httptest.NewRecorder()
	e.handler.ServeHTTP(rec, req)
	return rec
}

func decode(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil {
		t.Fatalf("not a JSON object: %q", rec.Body.String())
	}
	return m
}

func errMessage(t *testing.T, rec *httptest.ResponseRecorder, status int) string {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("want %d, got %d: %s", status, rec.Code, rec.Body.String())
	}
	e := decode(t, rec)["hata"].(map[string]any)
	if int(e["kod"].(float64)) != status {
		t.Fatalf("body kod %v != %d", e["kod"], status)
	}
	return e["mesaj"].(string)
}

func writeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}
