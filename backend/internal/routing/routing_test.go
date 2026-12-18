package routing

import (
	"reflect"
	"testing"

	"github.com/tetha42/code-night/backend/internal/model"
)

// Ported from legacy backend/test/risk-rota.test.js (graf.js sections).

func road(id, from, to string, km float64, status ...string) Edge {
	s := model.StatusOpen
	if len(status) > 0 {
		s = status[0]
	}
	return Edge{ID: id, Start: from, End: to, LengthKm: km, Status: s}
}

func find(t *testing.T, roads []Edge, vehicle Vehicle, source string, hospitals ...string) NearestResult {
	t.Helper()
	if len(hospitals) == 0 {
		hospitals = []string{"H1", "H2"}
	}
	r, err := NearestHospital(NearestHospitalInput{Source: source, Vehicle: vehicle, Roads: roads, Hospitals: hospitals})
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func TestParseVehicle(t *testing.T) {
	if v, ok := ParseVehicle("standart"); !ok || v != VehicleStandard {
		t.Error("standart")
	}
	for _, in := range []string{"4x4", "4X4", " 4x4 ", "ambulans", "AMBULANS"} {
		if v, ok := ParseVehicle(in); !ok || v != Vehicle4x4 {
			t.Errorf("%q", in)
		}
	}
	for _, in := range []string{"kamyon", "", "4x2", "__proto__"} {
		if _, ok := ParseVehicle(in); ok {
			t.Errorf("%q must be unknown", in)
		}
	}
}

func TestVehicleRulesAndCost(t *testing.T) {
	statuses := []string{"acik", "riskli", "kapali"}
	for vehicle, want := range map[Vehicle][3]bool{VehicleStandard: {true, false, false}, Vehicle4x4: {true, true, false}} {
		for i, s := range statuses {
			if vehicle.CanUse(s) != want[i] {
				t.Errorf("%s %s", vehicle, s)
			}
		}
	}
	if RoadCost(road("Y1", "a", "b", 10)) != 10 || RoadCost(road("Y1", "a", "b", 7, "riskli")) != 10.5 {
		t.Error("cost")
	}
	if Round2(1.1*1.5+2.2*1.5) != 4.95 {
		t.Error("round")
	}
	if CompareRoadIDs([]string{"Y01", "Y09"}, []string{"Y02", "Y05"}) >= 0 ||
		CompareRoadIDs([]string{"Y17"}, []string{"Y17", "Y02"}) >= 0 || CompareRoadIDs([]string{"Y1"}, []string{"Y1"}) != 0 {
		t.Error("CompareRoadIDs")
	}
}

func TestStandardAvoidsRiskyFourByFourPays150Percent(t *testing.T) {
	roads := []Edge{road("Y1", "K", "H1", 10, "riskli"), road("Y2", "K", "A", 5), road("Y3", "A", "H2", 20)}
	std := find(t, roads, VehicleStandard, "K")
	if *std.Target != "H2" || *std.Cost != 25 || !reflect.DeepEqual(std.Roads, []string{"Y2", "Y3"}) {
		t.Errorf("%+v", std)
	}
	d := find(t, roads, Vehicle4x4, "K")
	if *d.Target != "H1" || *d.Cost != 15 || *d.Km != 10 || !reflect.DeepEqual(d.Roads, []string{"Y1"}) {
		t.Errorf("%+v", d)
	}
	want := Step{Road: "Y1", From: "K", To: "H1", LengthKm: 10, Status: "riskli", Multiplier: 1.5, Cost: 15}
	if d.Steps[0] != want {
		t.Errorf("%+v", d.Steps[0])
	}
}

func TestPenaltyChangesDecision(t *testing.T) {
	r := find(t, []Edge{road("Y1", "K", "H1", 10, "riskli"), road("Y2", "K", "H2", 14)}, Vehicle4x4, "K")
	if *r.Target != "H2" || *r.Cost != 14 {
		t.Errorf("%+v", r)
	}
	want := []RankedHospital{{"H2", 14, []string{"Y2"}}, {"H1", 15, []string{"Y1"}}}
	if !reflect.DeepEqual(r.Ranking, want) {
		t.Errorf("%+v", r.Ranking)
	}
}

func TestLeastCostNotFewestRoads(t *testing.T) {
	roads := []Edge{road("Y1", "K", "H1", 30), road("Y2", "K", "A", 5), road("Y3", "A", "B", 5), road("Y4", "B", "H1", 5)}
	r := find(t, roads, VehicleStandard, "K", "H1")
	if *r.Cost != 15 || !reflect.DeepEqual(r.Roads, []string{"Y2", "Y3", "Y4"}) || !reflect.DeepEqual(r.Nodes, []string{"K", "A", "B", "H1"}) {
		t.Errorf("%+v", r)
	}
}

func TestUnreachableWithBlockingRoads(t *testing.T) {
	roads := []Edge{road("Y1", "K", "A", 4, "riskli"), road("Y2", "A", "H1", 3, "kapali"), road("Y3", "H1", "H2", 9)}
	r := find(t, roads, Vehicle4x4, "K")
	if r.Reachable || r.Target != nil || len(r.Roads) != 0 || !reflect.DeepEqual(r.Reached, []string{"A", "K"}) {
		t.Errorf("%+v", r)
	}
	if !reflect.DeepEqual(r.BlockingRoads, []BlockingRoad{{"Y2", "A", "H1", "kapali"}}) {
		t.Errorf("%+v", r.BlockingRoads)
	}
	std := find(t, roads, VehicleStandard, "K")
	if len(std.BlockingRoads) != 1 || std.BlockingRoads[0].ID != "Y1" {
		t.Errorf("%+v", std.BlockingRoads)
	}
}

func TestBidirectionalAndStepDirection(t *testing.T) {
	r := find(t, []Edge{road("Y1", "H1", "A", 4), road("Y2", "A", "K", 6)}, VehicleStandard, "K", "H1")
	got := [][3]string{}
	for _, s := range r.Steps {
		got = append(got, [3]string{s.Road, s.From, s.To})
	}
	if !reflect.DeepEqual(got, [][3]string{{"Y2", "K", "A"}, {"Y1", "A", "H1"}}) {
		t.Errorf("%v", got)
	}
}

func TestSourceIsHospital(t *testing.T) {
	r := find(t, []Edge{road("Y1", "H1", "H2", 5)}, VehicleStandard, "H1")
	if !r.Reachable || *r.Target != "H1" || *r.Cost != 0 || len(r.Roads) != 0 || r.Roads == nil {
		t.Errorf("%+v", r)
	}
}

func TestTieBreaks(t *testing.T) {
	roads := []Edge{road("Y1", "K", "H2", 10), road("Y2", "K", "H1", 10)}
	if *find(t, roads, VehicleStandard, "K").Target != "H1" {
		t.Error("smaller hospital ID wins")
	}
	reversed := []Edge{roads[1], roads[0]}
	if *find(t, reversed, VehicleStandard, "K").Target != "H1" {
		t.Error("input order must not matter")
	}
	paths := []Edge{road("Y02", "K", "A", 5), road("Y05", "A", "H1", 5), road("Y01", "K", "B", 5), road("Y09", "B", "H1", 5)}
	rev := []Edge{paths[3], paths[2], paths[1], paths[0]}
	for _, list := range [][]Edge{paths, rev} {
		if got := find(t, list, VehicleStandard, "K", "H1").Roads; !reflect.DeepEqual(got, []string{"Y01", "Y09"}) {
			t.Errorf("%v", got)
		}
	}
}

func TestFractionalCostWithoutNoise(t *testing.T) {
	r := find(t, []Edge{road("Y1", "K", "A", 1.1, "riskli"), road("Y2", "A", "H1", 2.2, "riskli")}, Vehicle4x4, "K")
	if *r.Cost != 4.95 || *r.Km != 3.3 {
		t.Errorf("%v %v", *r.Cost, *r.Km)
	}
}

func TestUnknownVehicleIsError(t *testing.T) {
	if _, err := NearestHospital(NearestHospitalInput{Source: "K", Vehicle: "kamyon"}); err == nil {
		t.Error("expected error")
	}
}

func TestIsolationSimulation(t *testing.T) {
	settlements := []model.Settlement{
		{ID: "M", Kind: model.KindCenter, HasHospital: true},
		{ID: "K1", Kind: model.KindVillage}, {ID: "K2", Kind: model.KindVillage}, {ID: "K3", Kind: model.KindVillage},
	}
	edges := []Edge{road("Y1", "M", "K1", 1), road("Y2", "K1", "K2", 1, "riskli"), road("Y3", "K3", "K3", 1, "kapali")}
	if got := IsolatedVillageIDs(settlements, edges, IsolationOptions{}); !reflect.DeepEqual(got, []string{"K3"}) {
		t.Errorf("%v", got)
	}
	closeY1 := IsolationOptions{Close: map[string]bool{"Y1": true}}
	if got := IsolatedVillageIDs(settlements, edges, closeY1); !reflect.DeepEqual(got, []string{"K1", "K2", "K3"}) {
		t.Errorf("%v", got)
	}
	both := IsolationOptions{Close: map[string]bool{"Y1": true}, Open: map[string]bool{"Y1": true}}
	if got := IsolatedVillageIDs(settlements, edges, both); !reflect.DeepEqual(got, []string{"K3"}) {
		t.Errorf("open wins: %v", got)
	}
	if got := IsolatedVillageIDs(settlements, nil, IsolationOptions{}); got == nil {
		t.Error("must be non-nil empty or filled")
	}
}
