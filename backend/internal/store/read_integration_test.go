package store

import (
	"errors"
	"sort"
	"testing"

	"github.com/tetha42/code-night/backend/internal/model"
)

func TestPingAndMigrateIdempotent(t *testing.T) {
	db, ctx := newTestStore(t, false)
	if err := db.Ping(ctx); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := db.Migrate(ctx); err != nil {
			t.Fatalf("migrate run %d: %v", i, err)
		}
	}
	var n int
	if err := db.pool.QueryRow(ctx, "SELECT count(*) FROM schema_migrations").Scan(&n); err != nil || n != 1 {
		t.Fatalf("schema_migrations rows = %d, err %v", n, err)
	}
}

func TestMigrateConcurrentIsSafe(t *testing.T) {
	db, ctx := newTestStore(t, false)
	errs := make(chan error, 4)
	for i := 0; i < 4; i++ {
		go func() { errs <- db.Migrate(ctx) }()
	}
	for i := 0; i < 4; i++ {
		if err := <-errs; err != nil {
			t.Fatal(err)
		}
	}
}

func TestMetaMatchesLegacy(t *testing.T) {
	db, ctx := newTestStore(t, true)
	m, err := db.Meta(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Districts) != 7 || len(m.WeatherRegions) != 7 {
		t.Fatalf("districts %v regions %v", m.Districts, m.WeatherRegions)
	}
	found := false
	for _, d := range m.Districts {
		found = found || d == "Güroymak"
	}
	if !found {
		t.Fatalf("Güroymak missing in %v", m.Districts)
	}
	if got := m.Statuses; len(got) != 3 || got[0] != "acik" || got[2] != "kapali" {
		t.Fatalf("statuses %v", got)
	}
	if got := m.RoadTypes; len(got) != 3 || got[0] != "asfalt" || got[1] != "stabilize" || got[2] != "toprak" {
		t.Fatalf("road types %v", got)
	}
}

func countDistrict(list []model.Settlement, d string) int {
	n := 0
	for _, s := range list {
		if s.District == d {
			n++
		}
	}
	return n
}

func TestListSettlementsFiltersAndShape(t *testing.T) {
	db, ctx := newTestStore(t, true)
	all, err := db.ListSettlements(ctx, SettlementFilter{})
	if err != nil || len(all) != 23 {
		t.Fatalf("all: %d, %v", len(all), err)
	}
	for i := 0; i < 7; i++ {
		if all[i].Kind != model.KindCenter {
			t.Fatalf("row %d is %s, want center first", i, all[i].Kind)
		}
	}
	byID := map[string]model.Settlement{}
	for _, s := range all {
		byID[s.ID] = s
	}
	if m := byID["M"]; m.Kind != "merkez" || !m.HasHospital || m.Population != nil {
		t.Fatalf("M = %+v", m)
	}
	if k := byID["K01"]; k.Kind != "koy" || k.HasHospital || k.Population == nil || *k.Population != 410 {
		t.Fatalf("K01 = %+v", k)
	}
	check := func(f SettlementFilter, want int) []model.Settlement {
		t.Helper()
		l, err := db.ListSettlements(ctx, f)
		if err != nil || len(l) != want || l == nil {
			t.Fatalf("%+v → %d rows (%v), want %d", f, len(l), err, want)
		}
		return l
	}
	for _, s := range check(SettlementFilter{District: "Merkez"}, countDistrict(all, "Merkez")) {
		if s.District != "Merkez" {
			t.Fatal("district filter leaked")
		}
	}
	check(SettlementFilter{Kind: model.KindCenter}, 7)
	check(SettlementFilter{Kind: model.KindVillage}, 16)
	check(SettlementFilter{District: "Güroymak"}, countDistrict(all, "Güroymak"))
	check(SettlementFilter{District: "Yok"}, 0)
}

func TestListSettlementsSorting(t *testing.T) {
	db, ctx := newTestStore(t, true)
	for _, order := range []string{OrderAsc, OrderDesc} {
		list, err := db.ListSettlements(ctx, SettlementFilter{SortBy: SortByAltitude, Order: order})
		if err != nil {
			t.Fatal(err)
		}
		for i := 1; i < len(list); i++ {
			a, b := list[i-1].AltitudeM, list[i].AltitudeM
			if (order == OrderAsc && a > b) || (order == OrderDesc && a < b) {
				t.Fatalf("altitude %s not sorted at %d", order, i)
			}
		}
		pop, err := db.ListSettlements(ctx, SettlementFilter{SortBy: SortByPopulation, Order: order})
		if err != nil {
			t.Fatal(err)
		}
		for _, s := range pop[16:] {
			if s.Population != nil {
				t.Fatalf("%s: nil populations must be last", order)
			}
		}
		for i := 1; i < 16; i++ {
			a, b := *pop[i-1].Population, *pop[i].Population
			if (order == OrderAsc && a > b) || (order == OrderDesc && a < b) {
				t.Fatalf("population %s not sorted at %d", order, i)
			}
		}
	}
	byName, err := db.ListSettlements(ctx, SettlementFilter{SortBy: SortByName})
	if err != nil {
		t.Fatal(err)
	}
	names := make([]string, len(byName))
	for i, s := range byName {
		names[i] = s.Name
	}
	if !sort.SliceIsSorted(names, func(i, j int) bool { return CompareTurkish(names[i], names[j]) < 0 }) {
		t.Fatalf("not Turkish-sorted: %q", names)
	}
	if names[0] != "Adilcevaz" || names[5] != "Çatakbaşı" || names[7] != "Gölkenarı" {
		t.Fatalf("unexpected Turkish order: %q", names)
	}
}

func TestSettlementLookupAndDetail(t *testing.T) {
	db, ctx := newTestStore(t, true)
	if _, err := db.GetSettlement(ctx, "NOPE"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("GetSettlement unknown: %v", err)
	}
	if _, err := db.SettlementDetail(ctx, "NOPE"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("SettlementDetail unknown: %v", err)
	}
	d, err := db.SettlementDetail(ctx, "M")
	if err != nil {
		t.Fatal(err)
	}
	wantIDs := []string{"Y01", "Y02", "Y03", "Y04", "Y13", "Y15"}
	if d.ID != "M" || len(d.ConnectedRoads) != 6 || len(d.Neighbors) != 6 {
		t.Fatalf("detail M: %d roads, %d neighbors", len(d.ConnectedRoads), len(d.Neighbors))
	}
	for i, cr := range d.ConnectedRoads {
		n := d.Neighbors[i]
		if cr.ID != wantIDs[i] || n.RoadID != wantIDs[i] || cr.Neighbor.ID != n.ID || n.ID == "M" ||
			n.Status != cr.Status || n.LengthKm != cr.LengthKm {
			t.Fatalf("road %d mismatch: %+v / %+v", i, cr, n)
		}
	}
	if d.ConnectedRoads[0].Neighbor.ID != "TAT" || d.Neighbors[0].Name != "Tatvan" {
		t.Fatalf("Y01 neighbor: %+v", d.ConnectedRoads[0].Neighbor)
	}
	k, err := db.SettlementDetail(ctx, "K01")
	if err != nil || len(k.ConnectedRoads) == 0 {
		t.Fatalf("K01 detail: %v", err)
	}
	for _, cr := range k.ConnectedRoads {
		if cr.Neighbor.ID == "K01" {
			t.Fatal("neighbor must be the other end")
		}
	}
}

func TestRoadsListAndGet(t *testing.T) {
	db, ctx := newTestStore(t, true)
	all, err := db.ListRoads(ctx, RoadFilter{})
	if err != nil || len(all) != 30 || all[0].ID != "Y01" || all[29].ID != "Y30" {
		t.Fatalf("roads: %d, %v", len(all), err)
	}
	if all[0].StartName == "" || all[0].EndName != "Tatvan" {
		t.Fatalf("names not joined: %+v", all[0])
	}
	closed, _ := db.ListRoads(ctx, RoadFilter{Status: model.StatusClosed})
	if len(closed) != 1 || closed[0].ID != "Y12" {
		t.Fatalf("closed: %+v", closed)
	}
	region, _ := db.ListRoads(ctx, RoadFilter{WeatherRegion: "Hizan"})
	if len(region) == 0 {
		t.Fatal("no Hizan roads")
	}
	for _, r := range region {
		if r.WeatherRegion != "Hizan" {
			t.Fatal("region filter leaked")
		}
	}
	if none, err := db.ListRoads(ctx, RoadFilter{Status: "kapali", WeatherRegion: "Yok"}); err != nil || none == nil || len(none) != 0 {
		t.Fatalf("empty list must be non-nil: %v %v", none, err)
	}
	if _, err := db.GetRoad(ctx, "Y999"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("GetRoad unknown: %v", err)
	}
	if r, err := db.GetRoad(ctx, "Y16"); err != nil || r.Status != model.StatusRisky {
		t.Fatalf("Y16: %+v %v", r, err)
	}
	unknown, err := db.UnknownRoadIDs(ctx, []string{"Y99", "Y01", "Y98"})
	if err != nil || len(unknown) != 2 || unknown[0] != "Y99" || unknown[1] != "Y98" {
		t.Fatalf("unknown ids: %v %v", unknown, err)
	}
}

func TestGraphSnapshot(t *testing.T) {
	db, ctx := newTestStore(t, true)
	g, err := db.Graph(ctx)
	if err != nil || len(g.Nodes) != 23 || len(g.Edges) != 30 {
		t.Fatalf("graph: %d nodes %d edges %v", len(g.Nodes), len(g.Edges), err)
	}
}

func TestWeatherQueries(t *testing.T) {
	db, ctx := newTestStore(t, true)
	all, err := db.ListWeather(ctx, WeatherFilter{})
	if err != nil || len(all) != 168 {
		t.Fatalf("weather: %d %v", len(all), err)
	}
	for i := 1; i < len(all); i++ {
		c := CompareTurkish(all[i-1].District, all[i].District)
		if c > 0 || (c == 0 && all[i-1].Hour >= all[i].Hour) {
			t.Fatalf("weather order broken at %d", i)
		}
	}
	h := 5
	if hour, _ := db.ListWeather(ctx, WeatherFilter{Hour: &h}); len(hour) != 7 {
		t.Fatalf("hour filter: %d", len(hour))
	}
	one, _ := db.ListWeather(ctx, WeatherFilter{District: "Hizan", Hour: &h})
	if len(one) != 1 || one[0].Hour != 5 || one[0].Time != "2027-01-15T05:00" {
		t.Fatalf("district+hour: %+v", one)
	}
	zero := 0
	if hz, _ := db.ListWeather(ctx, WeatherFilter{District: "Hizan", Hour: &zero}); len(hz) != 1 {
		t.Fatal("hour 0 must be filterable")
	}
	districts, err := db.WeatherDistricts(ctx)
	if err != nil || len(districts) != 7 {
		t.Fatalf("districts: %v %v", districts, err)
	}
	for in, want := range map[string]string{"hizan": "Hizan", "HIZAN": "Hizan", "guroymak": "Güroymak"} {
		if name, ok, err := db.ResolveWeatherDistrict(ctx, in); err != nil || !ok || name != want {
			t.Fatalf("resolve %q = %q,%v,%v", in, name, ok, err)
		}
	}
	if _, ok, _ := db.ResolveWeatherDistrict(ctx, "Yok"); ok {
		t.Fatal("unknown district resolved")
	}
	if rows, err := db.ListWeather(ctx, WeatherFilter{District: "Yok"}); err != nil || rows == nil || len(rows) != 0 {
		t.Fatalf("empty weather: %v %v", rows, err)
	}
}

func TestStatistics(t *testing.T) {
	db, ctx := newTestStore(t, true)
	st, err := db.Statistics(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(st.Districts) != 7 || st.HistoryTotal != 0 || st.MostChangedRoad != nil ||
		st.WeatherRecordCount != 168 || st.WeatherDistrictCount != 7 {
		t.Fatalf("stats: %+v", st)
	}
	villages, pop := 0, 0
	for _, d := range st.Districts {
		villages += d.VillageCount
		pop += d.Population
		if !d.HasHospital {
			t.Fatalf("%s has no hospital", d.District)
		}
	}
	if villages != 16 || pop == 0 {
		t.Fatalf("villages %d pop %d", villages, pop)
	}
	for _, s := range []string{"kapali", "acik"} {
		if _, err := db.UpdateRoadStatus(ctx, "Y05", model.StatusChange{Status: s, Who: "t", Reason: "r"}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.UpdateRoadStatus(ctx, "Y03", model.StatusChange{Status: "riskli", Who: "t", Reason: "r"}); err != nil {
		t.Fatal(err)
	}
	st, _ = db.Statistics(ctx)
	if st.HistoryTotal != 3 || st.MostChangedRoad == nil || st.MostChangedRoad.RoadID != "Y05" || st.MostChangedRoad.ChangeCount != 2 {
		t.Fatalf("after changes: %+v %+v", st, st.MostChangedRoad)
	}
}
