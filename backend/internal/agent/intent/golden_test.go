package intent

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"

	"github.com/tetha42/code-night/backend/internal/agent/language"
)

const seedDir = "../../../../data/seed/"

func loadContext(t testing.TB, defaultHour *int) Context {
	t.Helper()
	raw, err := os.ReadFile(seedDir + "yerlesimler.json")
	if err != nil {
		t.Fatal(err)
	}
	settlements, err := language.ParseSettlements(raw)
	if err != nil {
		t.Fatal(err)
	}
	roadsRaw, err := os.ReadFile(seedDir + "yollar.json")
	if err != nil {
		t.Fatal(err)
	}
	var roads []Road
	if err := json.Unmarshal(roadsRaw, &roads); err != nil {
		t.Fatal(err)
	}
	return Context{Settlements: settlements, Roads: roads, DefaultHour: defaultHour}
}

// generic round-trips any value through JSON so Go output and the JS golden compare structurally.
func generic(t testing.TB, v any) any {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	var out any
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	return out
}

type goldenFile struct {
	Resolutions []struct {
		Question    string          `json:"soru"`
		DefaultHour *int            `json:"varsayilan_saat"`
		Resolution  json.RawMessage `json:"cozumleme"`
	} `json:"resolutions"`
	Kur []struct {
		Raw         any             `json:"ham"`
		DefaultHour *int            `json:"varsayilan_saat"`
		Result      json.RawMessage `json:"sonuc"`
	} `json:"kur"`
	Diff []struct {
		A   *Resolution `json:"a"`
		B   *Resolution `json:"b"`
		Out []string    `json:"out"`
	} `json:"diff"`
	Vehicles []struct {
		In  string `json:"in"`
		Out struct {
			Vehicle    string  `json:"arac"`
			Assumption *string `json:"varsayim"`
		} `json:"out"`
	} `json:"vehicles"`
	RoadIDs []struct {
		In  string   `json:"in"`
		Out []string `json:"out"`
	} `json:"road_ids"`
	Help []struct {
		C   Resolution `json:"c"`
		Out string     `json:"out"`
	} `json:"help"`
}

func loadGolden(t *testing.T) goldenFile {
	t.Helper()
	raw, err := os.ReadFile("testdata/golden.json")
	if err != nil {
		t.Fatal(err)
	}
	var g goldenFile
	if err := json.Unmarshal(raw, &g); err != nil {
		t.Fatal(err)
	}
	return g
}

func TestResolveMatchesLegacy(t *testing.T) {
	g := loadGolden(t)
	if len(g.Resolutions) < 300 {
		t.Fatalf("golden too small: %d", len(g.Resolutions))
	}
	for _, c := range g.Resolutions {
		got := Resolve(c.Question, loadContext(t, c.DefaultHour))
		var want any
		if err := json.Unmarshal(c.Resolution, &want); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(generic(t, got), want) {
			t.Errorf("Resolve(%q, default=%v)\n got  %s\n want %s", c.Question, c.DefaultHour, mustJSON(got), c.Resolution)
		}
	}
}

func mustJSON(v any) string {
	raw, _ := json.Marshal(v)
	return string(raw)
}

func TestBuildFromModelMatchesLegacy(t *testing.T) {
	for _, c := range loadGolden(t).Kur {
		var want struct {
			Resolution json.RawMessage `json:"cozumleme"`
			Error      *string         `json:"hata"`
		}
		if err := json.Unmarshal(c.Result, &want); err != nil {
			t.Fatal(err)
		}
		got, err := BuildFromModel(c.Raw, loadContext(t, c.DefaultHour))
		if want.Error != nil {
			if err == nil || err.Error() != *want.Error {
				t.Errorf("BuildFromModel(%v) error = %v, want %q", c.Raw, err, *want.Error)
			}
			continue
		}
		if err != nil {
			t.Errorf("BuildFromModel(%v) unexpected error %v", c.Raw, err)
			continue
		}
		var wantRes any
		_ = json.Unmarshal(want.Resolution, &wantRes)
		if !reflect.DeepEqual(generic(t, got), wantRes) {
			t.Errorf("BuildFromModel(%v)\n got  %s\n want %s", c.Raw, mustJSON(got), want.Resolution)
		}
	}
}

func TestDiffMatchesLegacy(t *testing.T) {
	for i, c := range loadGolden(t).Diff {
		if got := Diff(c.A, c.B); !reflect.DeepEqual(got, c.Out) {
			t.Errorf("Diff #%d = %v, want %v", i, got, c.Out)
		}
	}
}

func TestVehicleAndRoadIDsMatchLegacy(t *testing.T) {
	g := loadGolden(t)
	for _, c := range g.Vehicles {
		got := FindVehicle(language.Simplify(c.In))
		want := ""
		if c.Out.Assumption != nil {
			want = *c.Out.Assumption
		}
		if got.Vehicle != c.Out.Vehicle || got.Assumption != want {
			t.Errorf("FindVehicle(%q) = %+v, want %+v", c.In, got, c.Out)
		}
	}
	for _, c := range g.RoadIDs {
		if got := FindRoadIDs(language.Simplify(c.In)); !reflect.DeepEqual(got, c.Out) {
			t.Errorf("FindRoadIDs(%q) = %v, want %v", c.In, got, c.Out)
		}
	}
}

func TestHelpTextMatchesLegacy(t *testing.T) {
	for _, c := range loadGolden(t).Help {
		if got := HelpText(c.C); got != c.Out {
			t.Errorf("HelpText = %q, want %q", got, c.Out)
		}
	}
}
