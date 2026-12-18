package store

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/tetha42/code-night/backend/internal/model"
)

// seedLockKey serialises concurrent seeders (transaction-level advisory lock).
const seedLockKey int64 = 0x4b53_5345_4544 // "KSSEED"

const (
	upsertSettlementSQL = `
		INSERT INTO settlements (id, name, district, kind, altitude_m, lat, lon, has_hospital, population)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, district = EXCLUDED.district,
			kind = EXCLUDED.kind, altitude_m = EXCLUDED.altitude_m, lat = EXCLUDED.lat,
			lon = EXCLUDED.lon, has_hospital = EXCLUDED.has_hospital, population = EXCLUDED.population`
	// A manually changed status is NOT overwritten on re-import (reset does that).
	upsertRoadSQL = `
		INSERT INTO roads (id, start_id, end_id, length_km, road_type, max_altitude_m, weather_region, status)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		ON CONFLICT (id) DO UPDATE SET start_id = EXCLUDED.start_id, end_id = EXCLUDED.end_id,
			length_km = EXCLUDED.length_km, road_type = EXCLUDED.road_type,
			max_altitude_m = EXCLUDED.max_altitude_m, weather_region = EXCLUDED.weather_region`
	upsertWeatherSQL = `
		INSERT INTO weather (district, hour, observed_at, snow_cm, wind_kmh, temperature_c)
		VALUES ($1, $2, $3, $4, $5, $6)
		ON CONFLICT (district, hour) DO UPDATE SET observed_at = EXCLUDED.observed_at,
			snow_cm = EXCLUDED.snow_cm, wind_kmh = EXCLUDED.wind_kmh, temperature_c = EXCLUDED.temperature_c`
)

// ImportSeed validates the seed files completely, then upserts everything in one
// transaction (nothing is written if anything is invalid). Re-running is idempotent
// and keeps manually changed road statuses and history; Reset wipes all tables first.
func (p *Postgres) ImportSeed(ctx context.Context, o SeedOptions) (SeedResult, error) {
	settlements, roads, err := readSettlementsAndRoads(o.Dir)
	if err != nil {
		return SeedResult{}, err
	}
	weather, err := readWeather(o.Dir)
	if err != nil {
		return SeedResult{}, err
	}
	var res SeedResult
	err = p.inTx(ctx, func(tx pgx.Tx) error {
		if err := lockSeed(ctx, tx); err != nil {
			return err
		}
		if o.Reset {
			// One statement: FK-safe regardless of order; identity restarts at 1.
			if _, err := tx.Exec(ctx, "TRUNCATE status_history, weather, roads, settlements RESTART IDENTITY"); err != nil {
				return fmt.Errorf("store: reset: %w", err)
			}
		}
		if res, err = writeSeed(ctx, tx, settlements, roads, weather); err != nil {
			return err
		}
		return nil
	})
	return res, err
}

// ImportSeedIfEmpty imports everything when there are no settlements; when only
// weather is empty it imports just weather (if hava.json exists). It returns nil
// when it wrote nothing. The check and the write share one locked transaction,
// so concurrent seeders never import twice.
func (p *Postgres) ImportSeedIfEmpty(ctx context.Context, dir string) (*SeedResult, error) {
	var res *SeedResult
	err := p.inTx(ctx, func(tx pgx.Tx) error {
		if err := lockSeed(ctx, tx); err != nil {
			return err
		}
		var settlementCount, weatherCount int
		if err := tx.QueryRow(ctx, "SELECT (SELECT count(*) FROM settlements), (SELECT count(*) FROM weather)").
			Scan(&settlementCount, &weatherCount); err != nil {
			return fmt.Errorf("store: count rows: %w", err)
		}
		switch {
		case settlementCount == 0:
			settlements, roads, err := readSettlementsAndRoads(dir)
			if err != nil {
				return err
			}
			weather, err := readWeather(dir)
			if err != nil {
				return err
			}
			r, err := writeSeed(ctx, tx, settlements, roads, weather)
			res = &r
			return err
		case weatherCount == 0:
			weather, err := readWeather(dir)
			if err != nil || weather == nil {
				return err
			}
			if err := writeWeather(ctx, tx, weather); err != nil {
				return err
			}
			res = &SeedResult{Weather: len(weather)}
		}
		return nil
	})
	return res, err
}

func lockSeed(ctx context.Context, tx pgx.Tx) error {
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", seedLockKey); err != nil {
		return fmt.Errorf("store: seed lock: %w", err)
	}
	return nil
}

func writeSeed(ctx context.Context, tx pgx.Tx, settlements []seedSettlement, roads []seedRoad, weather []model.WeatherRecord) (SeedResult, error) {
	batch := &pgx.Batch{}
	for _, s := range settlements {
		batch.Queue(upsertSettlementSQL, s.ID, s.Name, s.District, s.Kind, s.AltitudeM, s.Lat, s.Lon, s.HasHospital, s.Population)
	}
	for _, r := range roads {
		batch.Queue(upsertRoadSQL, r.ID, r.Start, r.End, r.LengthKm, r.Type, r.MaxAltitudeM, r.WeatherRegion, r.Status)
	}
	if err := runBatch(ctx, tx, batch); err != nil {
		return SeedResult{}, fmt.Errorf("store: write seed: %w", err)
	}
	if err := writeWeather(ctx, tx, weather); err != nil {
		return SeedResult{}, err
	}
	return SeedResult{Settlements: len(settlements), Roads: len(roads), Weather: len(weather)}, nil
}

func writeWeather(ctx context.Context, tx pgx.Tx, weather []model.WeatherRecord) error {
	batch := &pgx.Batch{}
	for _, w := range weather {
		batch.Queue(upsertWeatherSQL, w.District, w.Hour, w.Time, w.SnowCm, w.WindKmh, w.TemperatureC)
	}
	if err := runBatch(ctx, tx, batch); err != nil {
		return fmt.Errorf("store: write weather: %w", err)
	}
	return nil
}

// runBatch executes every queued statement and reports the first failure.
func runBatch(ctx context.Context, tx pgx.Tx, batch *pgx.Batch) error {
	if batch.Len() == 0 {
		return nil
	}
	results := tx.SendBatch(ctx, batch)
	var firstErr error
	for i := 0; i < batch.Len(); i++ {
		if _, err := results.Exec(); err != nil {
			firstErr = errors.Join(firstErr, err)
			break
		}
	}
	if err := results.Close(); err != nil && firstErr == nil {
		firstErr = err
	}
	return firstErr
}
