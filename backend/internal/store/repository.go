// Package store is the PostgreSQL data layer of Kış Kalkanı (port of legacy
// db.js + the data-access parts of depo-m2.js and kapatma.js).
//
// Conventions every caller can rely on:
//   - Lookups of a single entity (GetSettlement, GetRoad, SettlementDetail,
//     UpdateRoadStatus) return ErrNotFound (test with errors.Is) when the id
//     does not exist. They never return (nil, nil).
//   - List methods return an empty, non-nil slice when nothing matches, so
//     JSON encoding yields [] and never null.
//   - Orderings match the legacy service byte for byte: ids in binary (C)
//     order, Turkish names/districts with the Turkish alphabet (see
//     CompareTurkish), history newest first.
//   - Filter values arrive already validated/normalised by the HTTP layer
//     (e.g. "guroymak" → "Güroymak" is resolved by the caller).
//   - Timestamps (HistoryEntry.When, BulkStatusResult.When) are ISO 8601 UTC
//     with milliseconds: 2026-12-17T19:45:00.000Z.
package store

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/tetha42/code-night/backend/internal/model"
)

// ErrNotFound is returned by single-entity lookups when the id is unknown.
var ErrNotFound = errors.New("store: not found")

// UnknownRoadsError is returned by ApplyClosures when some ids do not exist.
// Nothing is written in that case (all or nothing, legacy kapatmaUygula).
type UnknownRoadsError struct {
	IDs []string // unknown ids, in input order
}

func (e *UnknownRoadsError) Error() string {
	return fmt.Sprintf("store: unknown road ids: %s", strings.Join(e.IDs, ", "))
}

// Settlement sort keys (legacy SIRALAMALAR) and directions (YONLER).
const (
	SortByAltitude   = "rakim"
	SortByPopulation = "nufus"
	SortByName       = "ad"
	OrderAsc         = "asc"
	OrderDesc        = "desc"
)

// SettlementFilter filters/sorts ListSettlements. Empty fields mean "no filter".
// Default order (SortBy ""): centers first, then villages, each by id.
// SortByPopulation always puts settlements without population (centers) last.
type SettlementFilter struct {
	District string // exact ilce
	Kind     string // model.KindCenter | model.KindVillage
	SortBy   string // "" | SortByAltitude | SortByPopulation | SortByName
	Order    string // "" (=asc) | OrderAsc | OrderDesc
}

// RoadFilter filters ListRoads (exact matches). Results are ordered by id.
type RoadFilter struct {
	Status        string
	Type          string
	WeatherRegion string
}

// HistoryFilter filters ListHistory. Who is a literal substring match
// (% and _ are NOT wildcards), RoadID exact, Limit <= 0 means no limit.
type HistoryFilter struct {
	Who    string
	RoadID string
	Limit  int
}

// WeatherFilter filters ListWeather. District "" = all; Hour nil = all hours.
// Results are ordered by Turkish district name, then hour.
type WeatherFilter struct {
	District string
	Hour     *int
}

// NeighborRef is the compact neighbor attached to each connected road.
type NeighborRef struct {
	ID       string `json:"id"`
	Name     string `json:"ad"`
	Kind     string `json:"tur"`
	District string `json:"ilce"`
}

// ConnectedRoad is a road touching a settlement plus the settlement at the other end.
type ConnectedRoad struct {
	model.Road
	Neighbor NeighborRef `json:"komsu"`
}

// Neighbor is one entry of SettlementDetail.Neighbors (legacy komsular).
type Neighbor struct {
	ID        string  `json:"id"`
	Name      string  `json:"ad"`
	District  string  `json:"ilce"`
	Kind      string  `json:"tur"`
	AltitudeM int     `json:"rakim_m"`
	RoadID    string  `json:"yol_id"`
	LengthKm  float64 `json:"uzunluk_km"`
	Status    string  `json:"durum"`
}

// SettlementDetail is GET /api/yerlesimler/{id} (legacy yerlesimDetay):
// the settlement fields flattened, plus connected roads and neighbors in road-id order.
type SettlementDetail struct {
	model.Settlement
	ConnectedRoads []ConnectedRoad `json:"bagli_yollar"`
	Neighbors      []Neighbor      `json:"komsular"`
}

// BulkChange is one road changed by a bulk update.
type BulkChange struct {
	RoadID    string `json:"yol_id"`
	OldStatus string `json:"eski_durum"`
	NewStatus string `json:"yeni_durum"`
	HistoryID int64  `json:"gecmis_id"`
}

// BulkSkip is one road skipped because it already had the target status.
type BulkSkip struct {
	RoadID string `json:"yol_id"`
	Reason string `json:"neden"` // `zaten "<durum>" durumunda`
}

// BulkStatusResult mirrors legacy topluDurumGuncelle's return value.
// All changed rows share the same timestamp When.
type BulkStatusResult struct {
	When         string       `json:"ne_zaman"`
	Status       string       `json:"durum"`
	Who          string       `json:"kim"`
	Reason       string       `json:"gerekce"`
	ChangedCount int          `json:"degisen_sayisi"`
	Changed      []BulkChange `json:"degisenler"`
	SkippedCount int          `json:"atlanan_sayisi"`
	Skipped      []BulkSkip   `json:"atlananlar"`
}

// DistrictSummary is one row of statistics per district (Turkish order).
type DistrictSummary struct {
	District     string `json:"ilce"`
	VillageCount int    `json:"koy_sayisi"`
	Population   int    `json:"nufus"`
	HasHospital  bool   `json:"hastane"`
}

// MostChangedRoad is the road with most history rows (ties → smaller id).
type MostChangedRoad struct {
	RoadID      string `json:"yol_id"`
	ChangeCount int    `json:"degisiklik_sayisi"`
	StartName   string `json:"baslangic_ad"`
	EndName     string `json:"bitis_ad"`
}

// Statistics holds the aggregate numbers GET /api/istatistik needs from the DB.
type Statistics struct {
	Districts            []DistrictSummary
	HistoryTotal         int
	MostChangedRoad      *MostChangedRoad // nil when there is no history
	WeatherRecordCount   int
	WeatherDistrictCount int
}

// SeedOptions controls ImportSeed.
type SeedOptions struct {
	Dir   string // directory with yerlesimler.json, yollar.json, optional hava.json
	Reset bool   // wipe all tables (history included) and restore seed road statuses
}

// SeedResult counts what an import wrote. Zero fields were not touched.
type SeedResult struct {
	Settlements int `json:"yerlesim"`
	Roads       int `json:"yol"`
	Weather     int `json:"hava"`
}

// Repository is everything the services need from persistent storage.
// Implemented by *Postgres. All methods are safe for concurrent use.
type Repository interface {
	// Ping checks connectivity (used by /health readiness).
	Ping(ctx context.Context) error
	// Migrate applies pending embedded migrations (idempotent, advisory-locked).
	Migrate(ctx context.Context) error
	// Close releases the pool.
	Close()

	// Meta returns distinct filter values (districts/regions Turkish-sorted).
	Meta(ctx context.Context) (model.Meta, error)
	// Graph returns all settlements (default order) and roads from one snapshot.
	Graph(ctx context.Context) (model.Graph, error)

	ListSettlements(ctx context.Context, f SettlementFilter) ([]model.Settlement, error)
	GetSettlement(ctx context.Context, id string) (model.Settlement, error)
	SettlementDetail(ctx context.Context, id string) (SettlementDetail, error)

	ListRoads(ctx context.Context, f RoadFilter) ([]model.Road, error)
	GetRoad(ctx context.Context, id string) (model.Road, error)
	// UnknownRoadIDs returns the ids that do not exist, preserving input order.
	UnknownRoadIDs(ctx context.Context, ids []string) ([]string, error)

	// UpdateRoadStatus sets a road's status and writes one history row in one tx.
	// A history row is written even if the status does not change (legacy parity).
	UpdateRoadStatus(ctx context.Context, id string, c model.StatusChange) (model.StatusUpdateResult, error)
	// BulkUpdateRoadStatus changes all ids in one tx; roads already in c.Status are
	// skipped (no history). Any error (e.g. unknown id → ErrNotFound) rolls back all.
	BulkUpdateRoadStatus(ctx context.Context, ids []string, c model.StatusChange) (BulkStatusResult, error)
	// ApplyClosures closes all ids (status kapali) atomically. Unknown ids →
	// *UnknownRoadsError and nothing is written. c.Status is ignored.
	ApplyClosures(ctx context.Context, ids []string, c model.StatusChange) (BulkStatusResult, error)

	// RoadHistory lists one road's history, newest first (no names).
	RoadHistory(ctx context.Context, roadID string) ([]model.HistoryEntry, error)
	// ListHistory lists all history with road end names, newest first.
	ListHistory(ctx context.Context, f HistoryFilter) ([]model.HistoryEntry, error)

	ListWeather(ctx context.Context, f WeatherFilter) ([]model.WeatherRecord, error)
	// WeatherDistricts lists districts having weather data, Turkish-sorted.
	WeatherDistricts(ctx context.Context) ([]string, error)
	// ResolveWeatherDistrict maps free-form input ("hizan", "GÜROYMAK") to the stored
	// district name; ok=false when no weather district matches (legacy ilceBul).
	ResolveWeatherDistrict(ctx context.Context, input string) (district string, ok bool, err error)

	Statistics(ctx context.Context) (Statistics, error)

	// ImportSeed validates the seed files fully, then upserts them in one tx.
	// Without Reset, road statuses already in the DB are kept.
	ImportSeed(ctx context.Context, o SeedOptions) (SeedResult, error)
	// ImportSeedIfEmpty imports everything when there are no settlements; if only
	// weather is empty it imports weather. Returns nil when nothing was written.
	ImportSeedIfEmpty(ctx context.Context, dir string) (*SeedResult, error)
}
