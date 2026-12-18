package store

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/tetha42/code-night/backend/internal/model"
)

const insertHistorySQL = `
	INSERT INTO status_history (road_id, who, changed_at, old_status, new_status, reason)
	VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`

func checkStatus(status string) error {
	if !model.ValidStatus(status) {
		return fmt.Errorf("store: invalid road status %q", status)
	}
	return nil
}

// UpdateRoadStatus changes one road's status and writes the history row in one
// transaction (both or neither). Unknown id → ErrNotFound. The history row is
// written even when the status does not change (legacy parity).
func (p *Postgres) UpdateRoadStatus(ctx context.Context, id string, c model.StatusChange) (model.StatusUpdateResult, error) {
	var result model.StatusUpdateResult
	if err := checkStatus(c.Status); err != nil {
		return result, err
	}
	err := p.inTx(ctx, func(tx pgx.Tx) error {
		var old string
		err := tx.QueryRow(ctx, "SELECT status FROM roads WHERE id = $1 FOR UPDATE", id).Scan(&old)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return fmt.Errorf("store: read road %q: %w", id, err)
		}
		when := nowMillis()
		if _, err := tx.Exec(ctx, "UPDATE roads SET status = $2 WHERE id = $1", id, c.Status); err != nil {
			return fmt.Errorf("store: update road %q: %w", id, err)
		}
		var historyID int64
		if err := tx.QueryRow(ctx, insertHistorySQL, id, c.Who, when, old, c.Status, c.Reason).Scan(&historyID); err != nil {
			return fmt.Errorf("store: write history for %q: %w", id, err)
		}
		if result.Road, err = getRoad(ctx, tx, id); err != nil {
			return err
		}
		result.History = model.HistoryEntry{
			ID: historyID, RoadID: id, Who: c.Who, When: formatTime(when),
			OldStatus: old, NewStatus: c.Status, Reason: c.Reason,
		}
		return nil
	})
	return result, err
}

// BulkUpdateRoadStatus changes all roads to c.Status in one transaction. Roads
// already in that status are skipped (no history row). An unknown id returns
// ErrNotFound and nothing is written.
func (p *Postgres) BulkUpdateRoadStatus(ctx context.Context, ids []string, c model.StatusChange) (BulkStatusResult, error) {
	return p.bulkUpdate(ctx, ids, c, false)
}

// ApplyClosures closes (status kapali) every listed road atomically. Unknown ids
// return *UnknownRoadsError and nothing is written; roads that are already closed
// are skipped (see BulkStatusResult.Skipped). c.Status is ignored.
func (p *Postgres) ApplyClosures(ctx context.Context, ids []string, c model.StatusChange) (BulkStatusResult, error) {
	c.Status = model.StatusClosed
	return p.bulkUpdate(ctx, ids, c, true)
}

func (p *Postgres) bulkUpdate(ctx context.Context, ids []string, c model.StatusChange, reportUnknown bool) (BulkStatusResult, error) {
	res := BulkStatusResult{
		Status: c.Status, Who: c.Who, Reason: c.Reason,
		Changed: []BulkChange{}, Skipped: []BulkSkip{},
	}
	if err := checkStatus(c.Status); err != nil {
		return res, err
	}
	err := p.inTx(ctx, func(tx pgx.Tx) error {
		// Lock rows in id order so concurrent bulk updates cannot deadlock.
		rows, err := tx.Query(ctx, "SELECT id, status FROM roads WHERE id = ANY($1) ORDER BY id FOR UPDATE", ids)
		if err != nil {
			return fmt.Errorf("store: lock roads: %w", err)
		}
		current := make(map[string]string, len(ids))
		for rows.Next() {
			var id, status string
			if err := rows.Scan(&id, &status); err != nil {
				rows.Close()
				return fmt.Errorf("store: lock roads: %w", err)
			}
			current[id] = status
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return fmt.Errorf("store: lock roads: %w", err)
		}
		var unknown []string
		for _, id := range ids {
			if _, ok := current[id]; !ok {
				unknown = append(unknown, id)
			}
		}
		if len(unknown) > 0 {
			if reportUnknown {
				return &UnknownRoadsError{IDs: unknown}
			}
			return fmt.Errorf("%w: road %s", ErrNotFound, unknown[0])
		}

		when := nowMillis()
		res.When = formatTime(when)
		batch := &pgx.Batch{}
		var changed []BulkChange
		for _, id := range ids {
			old := current[id]
			if old == c.Status { // also catches a duplicate id after its first change
				res.Skipped = append(res.Skipped, BulkSkip{RoadID: id, Reason: fmt.Sprintf("zaten %q durumunda", c.Status)})
				continue
			}
			current[id] = c.Status
			batch.Queue("UPDATE roads SET status = $2 WHERE id = $1", id, c.Status)
			batch.Queue(insertHistorySQL, id, c.Who, when, old, c.Status, c.Reason)
			changed = append(changed, BulkChange{RoadID: id, OldStatus: old, NewStatus: c.Status})
		}
		results := tx.SendBatch(ctx, batch)
		for i := range changed {
			if _, err := results.Exec(); err != nil {
				_ = results.Close()
				return fmt.Errorf("store: update road %q: %w", changed[i].RoadID, err)
			}
			if err := results.QueryRow().Scan(&changed[i].HistoryID); err != nil {
				_ = results.Close()
				return fmt.Errorf("store: write history for %q: %w", changed[i].RoadID, err)
			}
		}
		if err := results.Close(); err != nil {
			return fmt.Errorf("store: bulk update: %w", err)
		}
		if changed != nil {
			res.Changed = changed
		}
		return nil
	})
	if err != nil {
		return BulkStatusResult{}, err
	}
	res.ChangedCount, res.SkippedCount = len(res.Changed), len(res.Skipped)
	return res, nil
}

// RoadHistory lists one road's history, newest first (ties: larger id first).
// An unknown road yields an empty list: check existence with GetRoad first.
func (p *Postgres) RoadHistory(ctx context.Context, roadID string) ([]model.HistoryEntry, error) {
	rows, err := p.pool.Query(ctx, `
		SELECT id, road_id, who, changed_at, old_status, new_status, reason
		FROM status_history WHERE road_id = $1 ORDER BY changed_at DESC, id DESC`, roadID)
	if err != nil {
		return nil, fmt.Errorf("store: road history %q: %w", roadID, err)
	}
	list, err := collect(rows, func(r pgx.Row) (model.HistoryEntry, error) {
		var h model.HistoryEntry
		var at time.Time
		err := r.Scan(&h.ID, &h.RoadID, &h.Who, &at, &h.OldStatus, &h.NewStatus, &h.Reason)
		h.When = formatTime(at)
		return h, err
	})
	if err != nil {
		return nil, fmt.Errorf("store: road history %q: %w", roadID, err)
	}
	return list, nil
}

// escapeLike makes s a literal for LIKE/ILIKE: \, % and _ lose their meaning.
func escapeLike(s string) string {
	out := make([]rune, 0, len(s))
	for _, r := range s {
		if r == '\\' || r == '%' || r == '_' {
			out = append(out, '\\')
		}
		out = append(out, r)
	}
	return string(out)
}

// ListHistory lists all history with the road's end names, newest first.
// Who is a case-insensitive literal substring match (% and _ are plain characters).
func (p *Postgres) ListHistory(ctx context.Context, f HistoryFilter) ([]model.HistoryEntry, error) {
	sql := `
		SELECT g.id, g.road_id, g.who, g.changed_at, g.old_status, g.new_status, g.reason, b.name, e.name
		FROM status_history g
		JOIN roads r ON r.id = g.road_id
		JOIN settlements b ON b.id = r.start_id
		JOIN settlements e ON e.id = r.end_id
		WHERE ($1 = '' OR g.who ILIKE '%' || $1 || '%' ESCAPE '\')
		  AND ($2 = '' OR g.road_id = $2)
		ORDER BY g.changed_at DESC, g.id DESC`
	args := []any{escapeLike(f.Who), f.RoadID}
	if f.Limit > 0 {
		sql += " LIMIT $3"
		args = append(args, f.Limit)
	}
	rows, err := p.pool.Query(ctx, sql, args...)
	if err != nil {
		return nil, fmt.Errorf("store: list history: %w", err)
	}
	list, err := collect(rows, func(r pgx.Row) (model.HistoryEntry, error) {
		var h model.HistoryEntry
		var at time.Time
		err := r.Scan(&h.ID, &h.RoadID, &h.Who, &at, &h.OldStatus, &h.NewStatus, &h.Reason, &h.StartName, &h.EndName)
		h.When = formatTime(at)
		return h, err
	})
	if err != nil {
		return nil, fmt.Errorf("store: list history: %w", err)
	}
	return list, nil
}
