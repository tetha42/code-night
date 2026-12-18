package routing

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"

	"github.com/tetha42/code-night/backend/internal/model"
)

// golden.json is produced by running the LEGACY graf.js/risk.js over data/seed
// (24 hours × 2 vehicles × every settlement) plus randomized tie-heavy graphs.
type golden struct {
	Hospitals   []string           `json:"hastaneler"`
	Settlements []legacySettlement `json:"yerlesimler"`
	Hours       []struct {
		Hour    int    `json:"saat"`
		Edges   []Edge `json:"kenarlar"`
		Results []struct {
			Vehicle  string          `json:"arac"`
			Source   string          `json:"kaynak"`
			Expected json.RawMessage `json:"beklenen"`
		} `json:"sonuclar"`
	} `json:"saatler"`
	Random []struct {
		Vehicle   string          `json:"arac"`
		Source    string          `json:"kaynak"`
		Edges     []Edge          `json:"kenarlar"`
		Hospitals []string        `json:"hastaneler"`
		Expected  json.RawMessage `json:"beklenen"`
	} `json:"rastgele"`
	VehicleParse []struct {
		Input    string  `json:"girdi"`
		Expected *string `json:"beklenen"`
	} `json:"arac_coz"`
	Isolation []struct {
		Edges    []Edge   `json:"yollar"`
		Close    []string `json:"kapat"`
		Open     []string `json:"ac"`
		Expected []string `json:"beklenen"`
	} `json:"izole"`
	Round []struct {
		Input    float64 `json:"girdi"`
		Expected float64 `json:"beklenen"`
	} `json:"yuvarla"`
}

type legacySettlement struct {
	ID       string `json:"id"`
	District string `json:"ilce"`
	Kind     string `json:"tur"`
	Hospital bool   `json:"hastane"`
}

func (s legacySettlement) model() model.Settlement {
	return model.Settlement{ID: s.ID, District: s.District, Kind: s.Kind, HasHospital: s.Hospital}
}

func loadGolden(t testing.TB) golden {
	t.Helper()
	data, err := os.ReadFile("testdata/golden.json")
	if err != nil {
		t.Fatal(err)
	}
	var g golden
	if err := json.Unmarshal(data, &g); err != nil {
		t.Fatal(err)
	}
	return g
}

func assertSameJSON(t *testing.T, got any, want json.RawMessage, label string) bool {
	t.Helper()
	raw, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	var a, b any
	_ = json.Unmarshal(raw, &a)
	_ = json.Unmarshal(want, &b)
	// legacy omits erisilen/engelleyen_yollar on reachable results and always has them
	// (possibly empty) on unreachable ones; compare via normalized maps.
	if m, ok := a.(map[string]any); ok {
		if w, ok := b.(map[string]any); ok {
			for _, k := range []string{"erisilen", "engelleyen_yollar"} {
				if _, has := m[k]; !has {
					if lw, isList := w[k].([]any); isList && len(lw) == 0 {
						m[k] = []any{}
					}
				}
			}
		}
	}
	if !reflect.DeepEqual(a, b) {
		t.Errorf("%s mismatch\n got: %s\nwant: %s", label, raw, want)
		return false
	}
	return true
}

func TestGoldenNearestHospitalSeedAllHours(t *testing.T) {
	g := loadGolden(t)
	if len(g.Hours) != 24 {
		t.Fatalf("hours = %d", len(g.Hours))
	}
	count := 0
	for _, h := range g.Hours {
		for _, r := range h.Results {
			got, err := NearestHospital(NearestHospitalInput{Source: r.Source, Vehicle: Vehicle(r.Vehicle), Roads: h.Edges, Hospitals: g.Hospitals})
			if err != nil {
				t.Fatal(err)
			}
			if !assertSameJSON(t, got, r.Expected, r.Source+" "+r.Vehicle) {
				t.Fatalf("hour %d source %s vehicle %s", h.Hour, r.Source, r.Vehicle)
			}
			count++
		}
	}
	if count != 24*2*len(g.Settlements) {
		t.Fatalf("checked %d results", count)
	}
}

func TestGoldenNearestHospitalRandomGraphs(t *testing.T) {
	for i, c := range loadGolden(t).Random {
		got, err := NearestHospital(NearestHospitalInput{Source: c.Source, Vehicle: Vehicle(c.Vehicle), Roads: c.Edges, Hospitals: c.Hospitals})
		if err != nil {
			t.Fatal(err)
		}
		if !assertSameJSON(t, got, c.Expected, "random graph") {
			t.Fatalf("case %d", i)
		}
	}
}

func TestGoldenParseVehicle(t *testing.T) {
	for _, c := range loadGolden(t).VehicleParse {
		v, ok := ParseVehicle(c.Input)
		if ok != (c.Expected != nil) || (ok && string(v) != *c.Expected) {
			t.Errorf("ParseVehicle(%q) = %q,%v; legacy %v", c.Input, v, ok, c.Expected)
		}
	}
}

func TestGoldenIsolatedVillages(t *testing.T) {
	g := loadGolden(t)
	settlements := make([]model.Settlement, len(g.Settlements))
	for i, s := range g.Settlements {
		settlements[i] = s.model()
	}
	toSet := func(ids []string) map[string]bool {
		m := map[string]bool{}
		for _, id := range ids {
			m[id] = true
		}
		return m
	}
	for i, c := range g.Isolation {
		got := IsolatedVillageIDs(settlements, c.Edges, IsolationOptions{Close: toSet(c.Close), Open: toSet(c.Open)})
		if !reflect.DeepEqual(got, c.Expected) {
			t.Fatalf("case %d: got %v want %v", i, got, c.Expected)
		}
	}
}

func TestGoldenRound2(t *testing.T) {
	for _, c := range loadGolden(t).Round {
		if got := Round2(c.Input); got != c.Expected {
			t.Errorf("Round2(%v) = %v; legacy %v", c.Input, got, c.Expected)
		}
	}
}
