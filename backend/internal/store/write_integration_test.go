package store

import (
	"errors"
	"regexp"
	"testing"

	"github.com/tetha42/code-night/backend/internal/model"
)

var isoMillisPattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$`)

func change(status string) model.StatusChange {
	return model.StatusChange{Status: status, Who: "Test Operatörü", Reason: "Test gerekçesi"}
}

func TestUpdateRoadStatusWritesHistory(t *testing.T) {
	db, ctx := newTestStore(t, true)
	res, err := db.UpdateRoadStatus(ctx, "Y02", change("kapali"))
	if err != nil {
		t.Fatal(err)
	}
	h := res.History
	if res.Road.Status != "kapali" || res.Road.StartName == "" || h.RoadID != "Y02" || h.OldStatus != "acik" ||
		h.NewStatus != "kapali" || h.Who != "Test Operatörü" || h.Reason != "Test gerekçesi" || h.ID != 1 {
		t.Fatalf("result: %+v", res)
	}
	if !isoMillisPattern.MatchString(h.When) {
		t.Fatalf("ne_zaman format: %q", h.When)
	}
	got, _ := db.GetRoad(ctx, "Y02")
	if got.Status != "kapali" {
		t.Fatal("status not persisted")
	}
	// Same status again still writes a history row (legacy parity).
	if res, err = db.UpdateRoadStatus(ctx, "Y02", change("kapali")); err != nil || res.History.OldStatus != "kapali" {
		t.Fatalf("repeat: %+v %v", res, err)
	}
	hist, err := db.RoadHistory(ctx, "Y02")
	if err != nil || len(hist) != 2 || hist[0].ID <= hist[1].ID {
		t.Fatalf("history order: %+v %v", hist, err)
	}
	if hist[0].StartName != "" {
		t.Fatal("RoadHistory must not carry names")
	}
}

func TestUpdateRoadStatusErrors(t *testing.T) {
	db, ctx := newTestStore(t, true)
	if _, err := db.UpdateRoadStatus(ctx, "Y999", change("kapali")); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown road: %v", err)
	}
	if _, err := db.UpdateRoadStatus(ctx, "Y01", change("bozuk")); err == nil {
		t.Fatal("invalid status must fail")
	}
	if hist, _ := db.ListHistory(ctx, HistoryFilter{}); len(hist) != 0 {
		t.Fatalf("failed updates must not write history: %+v", hist)
	}
	if hist, err := db.RoadHistory(ctx, "Y01"); err != nil || hist == nil || len(hist) != 0 {
		t.Fatalf("empty history must be non-nil: %v %v", hist, err)
	}
}

func TestBulkUpdateAtomicAndSkips(t *testing.T) {
	db, ctx := newTestStore(t, true)
	res, err := db.BulkUpdateRoadStatus(ctx, []string{"Y08", "Y12", "Y11", "Y08"}, change("kapali"))
	if err != nil {
		t.Fatal(err)
	}
	// Y12 is already closed; the duplicate Y08 is skipped after its first change.
	if res.ChangedCount != 2 || res.SkippedCount != 2 || res.Changed[0].RoadID != "Y08" || res.Changed[1].RoadID != "Y11" ||
		res.Skipped[0].RoadID != "Y12" || res.Skipped[0].Reason != `zaten "kapali" durumunda` {
		t.Fatalf("bulk: %+v", res)
	}
	hist, _ := db.ListHistory(ctx, HistoryFilter{})
	if len(hist) != 2 || hist[0].When != res.When || hist[1].When != res.When {
		t.Fatalf("history rows must share the timestamp: %+v", hist)
	}
	// Unknown id → nothing written.
	before, _ := db.GetRoad(ctx, "Y01")
	_, err = db.BulkUpdateRoadStatus(ctx, []string{"Y01", "Y99"}, change("kapali"))
	if !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown: %v", err)
	}
	after, _ := db.GetRoad(ctx, "Y01")
	if before.Status != after.Status {
		t.Fatal("bulk must roll back")
	}
	empty, err := db.BulkUpdateRoadStatus(ctx, nil, change("kapali"))
	if err != nil || empty.Changed == nil || empty.Skipped == nil || empty.ChangedCount != 0 {
		t.Fatalf("empty bulk: %+v %v", empty, err)
	}
}

func TestApplyClosuresAllOrNothing(t *testing.T) {
	db, ctx := newTestStore(t, true)
	_, err := db.ApplyClosures(ctx, []string{"Y08", "Y98", "Y99"}, change("riskli"))
	var unknown *UnknownRoadsError
	if !errors.As(err, &unknown) || len(unknown.IDs) != 2 || unknown.IDs[0] != "Y98" {
		t.Fatalf("want UnknownRoadsError, got %v", err)
	}
	if r, _ := db.GetRoad(ctx, "Y08"); r.Status != "acik" {
		t.Fatal("nothing may be written on unknown ids")
	}
	list := []string{"Y08", "Y11", "Y14", "Y19", "Y20", "Y22", "Y27"}
	res, err := db.ApplyClosures(ctx, list, change("acik")) // Status is ignored
	if err != nil || res.ChangedCount != 7 || res.Status != "kapali" || res.SkippedCount != 0 {
		t.Fatalf("closures: %+v %v", res, err)
	}
	if r, _ := db.GetRoad(ctx, "Y27"); r.Status != "kapali" { // was riskli
		t.Fatal("Y27 must be closed")
	}
	again, err := db.ApplyClosures(ctx, list, change("kapali"))
	if err != nil || again.ChangedCount != 0 || again.SkippedCount != 7 {
		t.Fatalf("second apply: %+v %v", again, err)
	}
	if hist, _ := db.ListHistory(ctx, HistoryFilter{}); len(hist) != 7 {
		t.Fatalf("history rows = %d, want 7", len(hist))
	}
}

func TestListHistoryFilters(t *testing.T) {
	db, ctx := newTestStore(t, true)
	for _, c := range []struct{ road, who, status string }{
		{"Y21", "M2 Test", "kapali"}, {"Y21", "Başka", "acik"}, {"Y05", "m2 test", "riskli"}, {"Y06", "Ali", "riskli"},
	} {
		if _, err := db.UpdateRoadStatus(ctx, c.road, model.StatusChange{Status: c.status, Who: c.who, Reason: "g"}); err != nil {
			t.Fatal(err)
		}
	}
	all, err := db.ListHistory(ctx, HistoryFilter{})
	if err != nil || len(all) != 4 || all[0].RoadID != "Y06" || all[0].StartName == "" || all[0].EndName == "" {
		t.Fatalf("all: %+v %v", all, err)
	}
	if l, _ := db.ListHistory(ctx, HistoryFilter{Who: "M2"}); len(l) != 2 {
		t.Fatalf("kim=M2: %d", len(l))
	}
	l, _ := db.ListHistory(ctx, HistoryFilter{RoadID: "Y21"})
	if len(l) != 2 || l[0].NewStatus != "acik" || l[1].NewStatus != "kapali" {
		t.Fatalf("yol=Y21: %+v", l)
	}
	if l, _ := db.ListHistory(ctx, HistoryFilter{Limit: 1}); len(l) != 1 {
		t.Fatalf("limit: %d", len(l))
	}
	// % and _ are plain characters, not wildcards.
	for _, who := range []string{"%", "_", `\`} {
		if l, err := db.ListHistory(ctx, HistoryFilter{Who: who}); err != nil || l == nil || len(l) != 0 {
			t.Fatalf("who=%q: %v %v", who, l, err)
		}
	}
	if _, err := db.UpdateRoadStatus(ctx, "Y07", model.StatusChange{Status: "riskli", Who: "100%_x", Reason: "g"}); err != nil {
		t.Fatal(err)
	}
	if l, _ := db.ListHistory(ctx, HistoryFilter{Who: "0%_"}); len(l) != 1 {
		t.Fatalf("literal %%_ match: %d", len(l))
	}
}

func TestConcurrentBulkUpdatesDoNotDeadlock(t *testing.T) {
	db, ctx := newTestStore(t, true)
	done := make(chan error, 2)
	go func() {
		_, err := db.BulkUpdateRoadStatus(ctx, []string{"Y01", "Y02", "Y03"}, change("riskli"))
		done <- err
	}()
	go func() {
		_, err := db.BulkUpdateRoadStatus(ctx, []string{"Y03", "Y02", "Y01"}, change("kapali"))
		done <- err
	}()
	for i := 0; i < 2; i++ {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
}
