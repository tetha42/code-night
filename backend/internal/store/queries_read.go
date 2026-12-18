package store

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/tetha42/code-night/backend/internal/model"
)

const settlementColumns = `id, name, district, kind, altitude_m, lat, lon, has_hospital, population`

// roadSelect is the shared road query (legacy YOL_SELECT): ends' names joined in.
const roadSelect = `
	SELECT r.id, r.start_id, r.end_id, b.name, e.name, r.length_km, r.road_type,
	       r.max_altitude_m, r.weather_region, r.status
	FROM roads r
	JOIN settlements b ON b.id = r.start_id
	JOIN settlements e ON e.id = r.end_id`

func scanSettlement(row pgx.Row) (model.Settlement, error) {
	var s model.Settlement
	err := row.Scan(&s.ID, &s.Name, &s.District, &s.Kind, &s.AltitudeM, &s.Lat, &s.Lon, &s.HasHospital, &s.Population)
	return s, err
}

func scanRoad(row pgx.Row) (model.Road, error) {
	var r model.Road
	err := row.Scan(&r.ID, &r.Start, &r.End, &r.StartName, &r.EndName, &r.LengthKm, &r.Type,
		&r.MaxAltitudeM, &r.WeatherRegion, &r.Status)
	return r, err
}

// collect scans every row with scan; the result is never nil.
func collect[T any](rows pgx.Rows, scan func(pgx.Row) (T, error)) ([]T, error) {
	defer rows.Close()
	out := []T{}
	for rows.Next() {
		v, err := scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func listSettlements(ctx context.Context, q queryer, f SettlementFilter) ([]model.Settlement, error) {
	var where []string
	var args []any
	if f.District != "" {
		args = append(args, f.District)
		where = append(where, fmt.Sprintf("district = $%d", len(args)))
	}
	if f.Kind != "" {
		args = append(args, f.Kind)
		where = append(where, fmt.Sprintf("kind = $%d", len(args)))
	}
	sql := "SELECT " + settlementColumns + " FROM settlements"
	if len(where) > 0 {
		sql += " WHERE " + strings.Join(where, " AND ")
	}
	sql += " ORDER BY kind DESC, id" // centers ("merkez") before villages ("koy")
	rows, err := q.Query(ctx, sql, args...)
	if err != nil {
		return nil, fmt.Errorf("store: list settlements: %w", err)
	}
	list, err := collect(rows, scanSettlement)
	if err != nil {
		return nil, fmt.Errorf("store: list settlements: %w", err)
	}
	sortSettlements(list, f.SortBy, f.Order)
	return list, nil
}

// sortSettlements applies the legacy secondary sort on top of the default order.
// Altitude/population ties break by id; name ties keep the default order
// (centers first, then id), exactly like the legacy stable sorts.
func sortSettlements(list []model.Settlement, by, order string) {
	sign := 1
	if order == OrderDesc {
		sign = -1
	}
	switch by {
	case SortByAltitude:
		sort.SliceStable(list, func(i, j int) bool {
			if d := list[i].AltitudeM - list[j].AltitudeM; d != 0 {
				return sign*d < 0
			}
			return list[i].ID < list[j].ID
		})
	case SortByPopulation:
		sort.SliceStable(list, func(i, j int) bool {
			a, b := list[i].Population, list[j].Population
			if a == nil || b == nil {
				if a == nil && b == nil {
					return list[i].ID < list[j].ID
				}
				return a != nil // nil (centers) always last, in both directions
			}
			if d := *a - *b; d != 0 {
				return sign*d < 0
			}
			return list[i].ID < list[j].ID
		})
	case SortByName:
		sort.SliceStable(list, func(i, j int) bool {
			return sign*CompareTurkish(list[i].Name, list[j].Name) < 0
		})
	}
}

func getSettlement(ctx context.Context, q queryer, id string) (model.Settlement, error) {
	s, err := scanSettlement(q.QueryRow(ctx, "SELECT "+settlementColumns+" FROM settlements WHERE id = $1", id))
	if errors.Is(err, pgx.ErrNoRows) {
		return model.Settlement{}, ErrNotFound
	}
	if err != nil {
		return model.Settlement{}, fmt.Errorf("store: get settlement %q: %w", id, err)
	}
	return s, nil
}

func listRoads(ctx context.Context, q queryer, f RoadFilter) ([]model.Road, error) {
	var where []string
	var args []any
	add := func(column, value string) {
		if value != "" {
			args = append(args, value)
			where = append(where, fmt.Sprintf("%s = $%d", column, len(args)))
		}
	}
	add("r.status", f.Status)
	add("r.road_type", f.Type)
	add("r.weather_region", f.WeatherRegion)
	sql := roadSelect
	if len(where) > 0 {
		sql += " WHERE " + strings.Join(where, " AND ")
	}
	rows, err := q.Query(ctx, sql+" ORDER BY r.id", args...)
	if err != nil {
		return nil, fmt.Errorf("store: list roads: %w", err)
	}
	list, err := collect(rows, scanRoad)
	if err != nil {
		return nil, fmt.Errorf("store: list roads: %w", err)
	}
	return list, nil
}

func getRoad(ctx context.Context, q queryer, id string) (model.Road, error) {
	r, err := scanRoad(q.QueryRow(ctx, roadSelect+" WHERE r.id = $1", id))
	if errors.Is(err, pgx.ErrNoRows) {
		return model.Road{}, ErrNotFound
	}
	if err != nil {
		return model.Road{}, fmt.Errorf("store: get road %q: %w", id, err)
	}
	return r, nil
}

func (p *Postgres) ListSettlements(ctx context.Context, f SettlementFilter) ([]model.Settlement, error) {
	return listSettlements(ctx, p.pool, f)
}

func (p *Postgres) GetSettlement(ctx context.Context, id string) (model.Settlement, error) {
	return getSettlement(ctx, p.pool, id)
}

func (p *Postgres) ListRoads(ctx context.Context, f RoadFilter) ([]model.Road, error) {
	return listRoads(ctx, p.pool, f)
}

func (p *Postgres) GetRoad(ctx context.Context, id string) (model.Road, error) {
	return getRoad(ctx, p.pool, id)
}

// UnknownRoadIDs returns the ids that are not roads, in input order.
func (p *Postgres) UnknownRoadIDs(ctx context.Context, ids []string) ([]string, error) {
	return unknownRoadIDs(ctx, p.pool, ids)
}

func unknownRoadIDs(ctx context.Context, q queryer, ids []string) ([]string, error) {
	unknown := []string{}
	if len(ids) == 0 {
		return unknown, nil
	}
	rows, err := q.Query(ctx, "SELECT id FROM roads WHERE id = ANY($1)", ids)
	if err != nil {
		return nil, fmt.Errorf("store: check road ids: %w", err)
	}
	known, err := collect(rows, func(r pgx.Row) (string, error) {
		var id string
		return id, r.Scan(&id)
	})
	if err != nil {
		return nil, fmt.Errorf("store: check road ids: %w", err)
	}
	set := make(map[string]struct{}, len(known))
	for _, id := range known {
		set[id] = struct{}{}
	}
	for _, id := range ids {
		if _, ok := set[id]; !ok {
			unknown = append(unknown, id)
		}
	}
	return unknown, nil
}

// SettlementDetail is the legacy yerlesimDetay: roads touching the settlement
// (as start or end) in road-id order, each with the settlement at the other end.
func (p *Postgres) SettlementDetail(ctx context.Context, id string) (SettlementDetail, error) {
	s, err := getSettlement(ctx, p.pool, id)
	if err != nil {
		return SettlementDetail{}, err
	}
	rows, err := p.pool.Query(ctx, `
		SELECT r.id, r.start_id, r.end_id, b.name, e.name, r.length_km, r.road_type,
		       r.max_altitude_m, r.weather_region, r.status,
		       n.id, n.name, n.kind, n.district, n.altitude_m
		FROM roads r
		JOIN settlements b ON b.id = r.start_id
		JOIN settlements e ON e.id = r.end_id
		JOIN settlements n ON n.id = CASE WHEN r.start_id = $1 THEN r.end_id ELSE r.start_id END
		WHERE r.start_id = $1 OR r.end_id = $1
		ORDER BY r.id`, id)
	if err != nil {
		return SettlementDetail{}, fmt.Errorf("store: settlement detail %q: %w", id, err)
	}
	defer rows.Close()
	d := SettlementDetail{Settlement: s, ConnectedRoads: []ConnectedRoad{}, Neighbors: []Neighbor{}}
	for rows.Next() {
		var r model.Road
		var n Neighbor
		var altitude int
		err := rows.Scan(&r.ID, &r.Start, &r.End, &r.StartName, &r.EndName, &r.LengthKm, &r.Type,
			&r.MaxAltitudeM, &r.WeatherRegion, &r.Status, &n.ID, &n.Name, &n.Kind, &n.District, &altitude)
		if err != nil {
			return SettlementDetail{}, fmt.Errorf("store: settlement detail %q: %w", id, err)
		}
		d.ConnectedRoads = append(d.ConnectedRoads, ConnectedRoad{
			Road:     r,
			Neighbor: NeighborRef{ID: n.ID, Name: n.Name, Kind: n.Kind, District: n.District},
		})
		n.AltitudeM, n.RoadID, n.LengthKm, n.Status = altitude, r.ID, r.LengthKm, r.Status
		d.Neighbors = append(d.Neighbors, n)
	}
	if err := rows.Err(); err != nil {
		return SettlementDetail{}, fmt.Errorf("store: settlement detail %q: %w", id, err)
	}
	return d, nil
}

// Graph returns nodes and edges from one consistent snapshot.
func (p *Postgres) Graph(ctx context.Context) (model.Graph, error) {
	var g model.Graph
	tx, err := p.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return g, fmt.Errorf("store: graph: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if g.Nodes, err = listSettlements(ctx, tx, SettlementFilter{}); err != nil {
		return g, err
	}
	if g.Edges, err = listRoads(ctx, tx, RoadFilter{}); err != nil {
		return g, err
	}
	return g, nil
}

// distinctStrings runs a one-column query into a non-nil slice.
func distinctStrings(ctx context.Context, q queryer, sql string) ([]string, error) {
	rows, err := q.Query(ctx, sql)
	if err != nil {
		return nil, err
	}
	return collect(rows, func(r pgx.Row) (string, error) {
		var s string
		return s, r.Scan(&s)
	})
}

// Meta lists distinct filter values; districts and regions are Turkish-sorted.
func (p *Postgres) Meta(ctx context.Context) (model.Meta, error) {
	m := model.Meta{
		Statuses:  append([]string{}, model.Statuses...),
		Districts: nil,
	}
	var err error
	if m.Districts, err = distinctStrings(ctx, p.pool, "SELECT DISTINCT district FROM settlements"); err != nil {
		return m, fmt.Errorf("store: meta districts: %w", err)
	}
	if m.RoadTypes, err = distinctStrings(ctx, p.pool, `SELECT road_type FROM roads GROUP BY road_type ORDER BY road_type COLLATE "C"`); err != nil {
		return m, fmt.Errorf("store: meta road types: %w", err)
	}
	if m.WeatherRegions, err = distinctStrings(ctx, p.pool, "SELECT DISTINCT weather_region FROM roads"); err != nil {
		return m, fmt.Errorf("store: meta weather regions: %w", err)
	}
	SortTurkish(m.Districts)
	SortTurkish(m.WeatherRegions)
	return m, nil
}
