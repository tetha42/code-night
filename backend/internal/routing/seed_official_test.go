package routing

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// Official examples from data/seed/ornek_testler.json using the golden hourly edges
// (effective statuses computed by the legacy risk engine).
func TestOfficialRouteExamples(t *testing.T) {
	g := loadGolden(t)
	data, err := os.ReadFile("../../../data/seed/ornek_testler.json")
	if err != nil {
		t.Fatal(err)
	}
	var examples []struct {
		Query   string   `json:"sorgu"`
		Vehicle string   `json:"arac"`
		Hour    string   `json:"saat"`
		Target  string   `json:"beklenen_hedef"`
		Cost    float64  `json:"beklenen_maliyet"`
		Roads   []string `json:"beklenen_yollar"`
	}
	if err := json.Unmarshal(data, &examples); err != nil {
		t.Fatal(err)
	}
	checked := 0
	for _, ex := range examples {
		if ex.Query == "" {
			continue
		}
		hour := int(ex.Hour[0]-'0')*10 + int(ex.Hour[1]-'0')
		vehicle, ok := ParseVehicle(ex.Vehicle)
		if !ok {
			t.Fatalf("vehicle %q", ex.Vehicle)
		}
		r := find2(t, g, hour, vehicle, ex.Query[:3])
		if *r.Target != ex.Target || *r.Cost != ex.Cost || !reflect.DeepEqual(r.Roads, ex.Roads) {
			t.Errorf("%s: got %s %v %v", ex.Query, *r.Target, *r.Cost, r.Roads)
		}
		checked++
	}
	if checked != 2 {
		t.Fatalf("checked %d route examples", checked)
	}
}

func find2(t *testing.T, g golden, hour int, v Vehicle, source string) NearestResult {
	t.Helper()
	for len(source) > 0 && source[len(source)-1] == ' ' {
		source = source[:len(source)-1]
	}
	r, err := NearestHospital(NearestHospitalInput{Source: source, Vehicle: v, Roads: g.Hours[hour].Edges, Hospitals: g.Hospitals})
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func BenchmarkNearestHospital(b *testing.B) {
	g := loadGolden(b)
	edges := g.Hours[7].Edges
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if _, err := NearestHospital(NearestHospitalInput{Source: "K06", Vehicle: Vehicle4x4, Roads: edges, Hospitals: g.Hospitals}); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkAllVillagesBothVehicles(b *testing.B) {
	g := loadGolden(b)
	edges := g.Hours[3].Edges
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		for _, s := range g.Settlements {
			for _, v := range Vehicles() {
				_, _ = NearestHospital(NearestHospitalInput{Source: s.ID, Vehicle: v, Roads: edges, Hospitals: g.Hospitals})
			}
		}
	}
}
