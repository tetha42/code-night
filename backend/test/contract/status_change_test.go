//go:build contract

package contract_test

import (
	"regexp"
	"strings"
	"testing"
)

var isoTimestamp = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$`)

func TestStatusPatchWritesHistory(t *testing.T) {
	restoreRoadStatus(t, "Y01")
	before := roadState(t, "Y01")
	next := "kapali"
	if before == "kapali" {
		next = "acik"
	}
	r := patch(t, "/api/yollar/Y01/durum", statusBody(next))
	wantStatus(t, r, 200)
	if path(r.JSON(), "yol", "durum") != next {
		t.Fatalf("yol.durum = %v", path(r.JSON(), "yol", "durum"))
	}
	rec := path(r.JSON(), "gecmis_kaydi")
	if path(rec, "yol_id") != "Y01" || path(rec, "eski_durum") != before || path(rec, "yeni_durum") != next ||
		path(rec, "kim") != "Contract Test" || path(rec, "gerekce") != "Contract test gerekçesi" {
		t.Fatalf("gecmis_kaydi = %v", rec)
	}
	if !isoTimestamp.MatchString(text(path(rec, "ne_zaman"))) {
		t.Fatalf("ne_zaman = %v", path(rec, "ne_zaman"))
	}
	if roadState(t, "Y01") != next {
		t.Fatalf("state not persisted")
	}
}

func TestStatusPatchVariantsAndHistoryOrder(t *testing.T) {
	restoreRoadStatus(t, "Y02")
	startState := roadState(t, "Y02")
	startCount := roadHistoryCount(t, "Y02")
	// Walk through three states that never repeat the current one.
	steps := []struct{ method, path, to string }{
		{"PATCH", "/api/yollar/Y02", "riskli"},
		{"PUT", "/api/yollar/Y02/durum", "kapali"},
		{"PUT", "/api/yollar/Y02", "acik"},
	}
	if startState == "riskli" {
		steps[0].to, steps[1].to, steps[2].to = "kapali", "acik", "riskli"
	} else if startState == "kapali" {
		steps[0].to, steps[1].to, steps[2].to = "riskli", "acik", "kapali"
	}
	var last any
	for _, s := range steps {
		r := send(t, s.method, s.path, withJSON(statusBody(s.to)))
		wantStatus(t, r, 200)
		last = r.JSON()
	}
	if path(last, "gecmis_kaydi", "eski_durum") != steps[1].to {
		t.Fatalf("eski_durum = %v, want %s", path(last, "gecmis_kaydi", "eski_durum"), steps[1].to)
	}
	history := list(t, getOK(t, "/api/yollar/Y02/gecmis"), "gecmis")
	if len(history) != startCount+3 {
		t.Fatalf("history rows = %d, want %d", len(history), startCount+3)
	}
	got := field(t, history[:3], "yeni_durum")
	wantStrings(t, got, []string{steps[2].to, steps[1].to, steps[0].to}, "newest-first yeni_durum")
	if !(num(path(history[0], "id")) > num(path(history[1], "id")) && num(path(history[1], "id")) > num(path(history[2], "id"))) {
		t.Fatalf("history ids not strictly descending")
	}
	hasKeys(t, history[0], "history row", "id", "yol_id", "kim", "ne_zaman", "eski_durum", "yeni_durum", "gerekce")
	wantError(t, get(t, "/api/yollar/Y999/gecmis"), 404)
}

func TestStatusPatchUnknownRoadIs404First(t *testing.T) {
	wantError(t, patch(t, "/api/yollar/Y999/durum", statusBody("acik")), 404)
	wantError(t, send(t, "PATCH", "/api/yollar/Y999/durum", withRaw("{bozuk")), 404)
	wantError(t, patch(t, "/api/yollar/Y999", map[string]any{"durum": "uçuk"}), 404)
}

func TestStatusPatchRejectsInvalidBodies(t *testing.T) {
	restoreRoadStatus(t, "Y03")
	beforeHistory := roadHistoryCount(t, "Y03")
	current := roadState(t, "Y03")
	other := distinctStatus(current)
	const p = "/api/yollar/Y03/durum"
	wantError(t, patch(t, p, statusBody("karli")), 400)
	wantError(t, patch(t, p, map[string]any{"durum": other, "gerekce": "x"}), 400)
	wantError(t, patch(t, p, map[string]any{"durum": other, "kim": "x"}), 400)
	wantError(t, patch(t, p, map[string]any{"durum": other, "kim": "   ", "gerekce": "x"}), 400)
	wantError(t, patch(t, p, map[string]any{"durum": other, "kim": 5, "gerekce": "x"}), 400)
	wantError(t, send(t, "PATCH", p, withRaw("{bozuk json")), 400)
	wantError(t, send(t, "PATCH", p, withRaw("[1,2]")), 400)
	wantError(t, send(t, "PATCH", p), 400)
	same := patch(t, p, statusBody(current))
	wantError(t, same, 400)
	if !strings.Contains(errorMessage(same), "zaten") {
		t.Fatalf("same-status message lacks 'zaten': %q", errorMessage(same))
	}
	if roadHistoryCount(t, "Y03") != beforeHistory || roadState(t, "Y03") != current {
		t.Fatalf("invalid bodies changed state")
	}
}

func TestOversizedBodyIs413AndRoadUnchanged(t *testing.T) {
	before := roadState(t, "Y07")
	r := send(t, "PATCH", "/api/yollar/Y07/durum", withRaw(strings.Repeat("a", 1_100_000)))
	wantError(t, r, 413)
	if roadState(t, "Y07") != before {
		t.Fatalf("road changed after 413")
	}
}

func TestHistoryListAndFilters(t *testing.T) {
	restoreRoadStatus(t, "Y21")
	reason := map[string]any{"kim": "M2 Test", "gerekce": `Çığ, "acil" kapatma`}
	mk := func(status string) {
		body := map[string]any{"durum": status}
		for k, v := range reason {
			body[k] = v
		}
		wantStatus(t, patch(t, "/api/yollar/Y21", body), 200)
	}
	baseline := len(list(t, getOK(t, "/api/gecmis?kim=M2"), "kim=M2"))
	baselineRoad := len(list(t, getOK(t, "/api/gecmis?yol=Y21"), "yol=Y21"))
	startState := roadState(t, "Y21")
	first := "kapali"
	if startState == "kapali" {
		first = "acik"
	}
	mk(first)
	mk(startState)
	if n := len(list(t, getOK(t, "/api/gecmis?kim=M2"), "kim")); n != baseline+2 {
		t.Fatalf("kim=M2 rows = %d, want %d", n, baseline+2)
	}
	rows := list(t, getOK(t, "/api/gecmis?yol=Y21"), "yol")
	if len(rows) != baselineRoad+2 {
		t.Fatalf("yol=Y21 rows = %d", len(rows))
	}
	wantStrings(t, field(t, rows[:2], "yeni_durum"), []string{startState, first}, "Y21 newest-first")
	if n := len(list(t, getOK(t, "/api/gecmis?limit=1"), "limit")); n != 1 {
		t.Fatalf("limit=1 returned %d", n)
	}
	wantError(t, get(t, "/api/gecmis?yol=Y99"), 404)
	wantError(t, get(t, "/api/gecmis?limit=0"), 400)
	csv := get(t, "/api/gecmis.csv?yol=Y21")
	wantStatus(t, csv, 200)
	if !strings.Contains(csv.Text(), `"Çığ, ""acil"" kapatma"`) {
		t.Fatalf("csv does not quote the reason:\n%.400s", csv.Text())
	}
}

func TestHistoryWildcardCharactersAreLiteral(t *testing.T) {
	all := list(t, getOK(t, "/api/gecmis"), "gecmis")
	for _, g := range all {
		if strings.ContainsAny(text(path(g, "kim")), "%_") {
			t.Skip("history already contains wildcard-like names")
		}
	}
	equalJSON(t, getOK(t, "/api/gecmis?kim=%25"), `[]`, "kim=%")
	equalJSON(t, getOK(t, "/api/gecmis?kim=_"), `[]`, "kim=_")
}

func TestHistoryRowsCarryEndpointNames(t *testing.T) {
	restoreRoadStatus(t, "Y04")
	setRoadStatus(t, "Y04", distinctStatus(roadState(t, "Y04")))
	all := list(t, getOK(t, "/api/gecmis"), "gecmis")
	if len(all) == 0 {
		t.Fatal("no history")
	}
	for _, g := range all {
		if path(g, "baslangic_ad") == nil || path(g, "bitis_ad") == nil {
			t.Fatalf("history row lacks endpoint names: %v", g)
		}
	}
	if path(all[0], "yol_id") != "Y04" {
		t.Fatalf("newest row road = %v, want Y04", path(all[0], "yol_id"))
	}
}

func TestBulkStatus(t *testing.T) {
	restoreAllRoads(t)
	const p = "/api/yollar/toplu-durum"
	neden := map[string]any{"kim": "M2 Test", "gerekce": "Toplu test"}
	body := func(filter map[string]any, status string) map[string]any {
		b := map[string]any{"filtre": filter, "durum": status}
		for k, v := range neden {
			b[k] = v
		}
		return b
	}
	before := historyCount(t)
	r := post(t, p, body(map[string]any{"hava_bolgesi": "hizan", "tip": "stabilize"}, "riskli"))
	wantStatus(t, r, 200)
	changed := list(t, path(r.JSON(), "degisenler"), "degisenler")
	got := field(t, changed, "yol_id")
	if len(got) == 0 || !sameStrings(got, []string{"Y09", "Y11"}) {
		t.Fatalf("degisenler = %v, want [Y09 Y11]", got)
	}
	if historyCount(t) != before+2 {
		t.Fatalf("history grew by %d, want 2", historyCount(t)-before)
	}
	if roadState(t, "Y11") != "riskli" {
		t.Fatalf("Y11 = %s", roadState(t, "Y11"))
	}
	wantError(t, post(t, p, map[string]any{"filtre": map[string]any{"yollar": []string{"Y99"}}, "durum": "bozuk"}), 404)
	wantError(t, post(t, p, body(map[string]any{"hava_bolgesi": "Van"}, "acik")), 404)
	wantError(t, post(t, p, body(map[string]any{}, "acik")), 400)
	if historyCount(t) != before+2 {
		t.Fatalf("failed bulk calls wrote history")
	}
	back := post(t, p, body(map[string]any{"yollar": []string{"Y09", "Y11"}}, "acik"))
	wantStatus(t, back, 200)
	if num(path(back.JSON(), "degisen_sayisi")) != 2 {
		t.Fatalf("degisen_sayisi = %v", path(back.JSON(), "degisen_sayisi"))
	}
}

func TestStatusChangeAffectsRiskAndRoute(t *testing.T) {
	restoreRoadStatus(t, "Y21")
	if roadState(t, "Y21") == "kapali" {
		t.Skip("Y21 already closed in this database")
	}
	setRoadStatus(t, "Y21", "kapali")
	y21 := getOK(t, "/api/yollar/Y21/risk?saat=07")
	if path(y21, "hesaplanan_durum") != "acik" || path(y21, "durum") != "kapali" {
		t.Fatalf("Y21 risk = %v", y21)
	}
	r := getOK(t, "/api/rota?kaynak=K09&arac=standart&saat=07")
	for _, id := range list(t, path(r, "yollar"), "yollar") {
		if id == "Y21" {
			t.Fatalf("route still uses closed Y21")
		}
	}
	setRoadStatus(t, "Y21", "acik")
	if c := num(path(getOK(t, "/api/rota?kaynak=K09&arac=standart&saat=07"), "maliyet")); c != 9 {
		t.Fatalf("cost after reopening = %v, want 9", c)
	}
}
