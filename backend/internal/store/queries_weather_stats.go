package store

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/tetha42/code-night/backend/internal/model"
)

// ListWeather returns hourly weather ordered by Turkish district name, then hour.
func (p *Postgres) ListWeather(ctx context.Context, f WeatherFilter) ([]model.WeatherRecord, error) {
	var hour *int16
	if f.Hour != nil {
		h := int16(*f.Hour)
		hour = &h
	}
	rows, err := p.pool.Query(ctx, `
		SELECT district, hour, observed_at, snow_cm, wind_kmh, temperature_c FROM weather
		WHERE ($1 = '' OR district = $1) AND ($2::smallint IS NULL OR hour = $2)`, f.District, hour)
	if err != nil {
		return nil, fmt.Errorf("store: list weather: %w", err)
	}
	list, err := collect(rows, func(r pgx.Row) (model.WeatherRecord, error) {
		var w model.WeatherRecord
		var h int16
		err := r.Scan(&w.District, &h, &w.Time, &w.SnowCm, &w.WindKmh, &w.TemperatureC)
		w.Hour = int(h)
		return w, err
	})
	if err != nil {
		return nil, fmt.Errorf("store: list weather: %w", err)
	}
	sortWeather(list)
	return list, nil
}

func sortWeather(list []model.WeatherRecord) {
	// Insertion-friendly: data is tiny (7 districts × 24 h); sort.Slice with the
	// Turkish comparator keeps parity with the legacy sort.
	lessWeather := func(a, b model.WeatherRecord) bool {
		if c := CompareTurkish(a.District, b.District); c != 0 {
			return c < 0
		}
		return a.Hour < b.Hour
	}
	sortStable(list, lessWeather)
}

// WeatherDistricts lists districts that have weather data, Turkish-sorted.
func (p *Postgres) WeatherDistricts(ctx context.Context) ([]string, error) {
	list, err := distinctStrings(ctx, p.pool, "SELECT DISTINCT district FROM weather")
	if err != nil {
		return nil, fmt.Errorf("store: weather districts: %w", err)
	}
	SortTurkish(list)
	return list, nil
}

// ResolveWeatherDistrict maps "hizan"/"GÜROYMAK" to the stored district name.
func (p *Postgres) ResolveWeatherDistrict(ctx context.Context, input string) (string, bool, error) {
	districts, err := p.WeatherDistricts(ctx)
	if err != nil {
		return "", false, err
	}
	name, ok := MatchName(input, districts)
	return name, ok, nil
}

// Statistics returns the aggregates that only the database can answer cheaply
// (per-district summary, history counters, weather counters) from one snapshot.
func (p *Postgres) Statistics(ctx context.Context) (Statistics, error) {
	var st Statistics
	tx, err := p.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return st, fmt.Errorf("store: statistics: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	rows, err := tx.Query(ctx, `
		SELECT district, count(*) FILTER (WHERE kind = 'koy'), COALESCE(sum(population), 0)::int, bool_or(has_hospital)
		FROM settlements GROUP BY district`)
	if err != nil {
		return st, fmt.Errorf("store: statistics districts: %w", err)
	}
	if st.Districts, err = collect(rows, func(r pgx.Row) (DistrictSummary, error) {
		var d DistrictSummary
		return d, r.Scan(&d.District, &d.VillageCount, &d.Population, &d.HasHospital)
	}); err != nil {
		return st, fmt.Errorf("store: statistics districts: %w", err)
	}
	sortStable(st.Districts, func(a, b DistrictSummary) bool { return CompareTurkish(a.District, b.District) < 0 })

	err = tx.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM status_history),
		(SELECT count(*) FROM weather),
		(SELECT count(DISTINCT district) FROM weather)`).
		Scan(&st.HistoryTotal, &st.WeatherRecordCount, &st.WeatherDistrictCount)
	if err != nil {
		return st, fmt.Errorf("store: statistics counters: %w", err)
	}

	var top MostChangedRoad
	err = tx.QueryRow(ctx, `
		SELECT g.road_id, count(*), b.name, e.name
		FROM status_history g
		JOIN roads r ON r.id = g.road_id
		JOIN settlements b ON b.id = r.start_id
		JOIN settlements e ON e.id = r.end_id
		GROUP BY g.road_id, b.name, e.name
		ORDER BY count(*) DESC, g.road_id LIMIT 1`).Scan(&top.RoadID, &top.ChangeCount, &top.StartName, &top.EndName)
	switch {
	case err == nil:
		st.MostChangedRoad = &top
	case err != pgx.ErrNoRows:
		return st, fmt.Errorf("store: statistics most changed road: %w", err)
	}
	return st, nil
}
