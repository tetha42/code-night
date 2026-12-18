package risk

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"

	"github.com/tetha42/code-night/backend/internal/model"
)

// goldenFile is produced by running the LEGACY risk.js (see testdata/README in the
// task scratchpad generator); Go must reproduce it byte-for-byte as JSON values.
type goldenFile struct {
	SeedRisk  []riskCase `json:"seed_risk"`
	Synthetic []riskCase `json:"sentetik"`
	ParseHour []struct {
		Input    string `json:"girdi"`
		Expected *int   `json:"beklenen"`
	} `json:"saat_coz"`
	DistrictKey []struct {
		Input    string `json:"girdi"`
		Expected string `json:"beklenen"`
	} `json:"ilce_anahtari"`
	DistrictMatch []struct {
		Input    string  `json:"girdi"`
		Expected *string `json:"beklenen"`
	} `json:"ilce_esle"`
	Districts []string `json:"ilceler"`
	Texts     []struct {
		Hour int    `json:"saat"`
		Text string `json:"saat_metni"`
		Time string `json:"zaman"`
	} `json:"saat_metinleri"`
	WeatherFile []struct {
		Input   json.RawMessage `json:"girdi"`
		Records []any           `json:"kayitlar"`
		Error   string          `json:"hata"`
	} `json:"hava_dosyasi"`
	Rules json.RawMessage `json:"kurallar"`
	Night []struct {
		Hour  int  `json:"saat"`
		Night bool `json:"gece"`
	} `json:"gece"`
}

type riskCase struct {
	Road struct {
		ID           string `json:"id"`
		Type         string `json:"tip"`
		MaxAltitudeM int    `json:"en_yuksek_rakim_m"`
		Status       string `json:"durum"`
	} `json:"yol"`
	Weather  *Weather        `json:"hava"`
	Hour     *int            `json:"saat"`
	Expected json.RawMessage `json:"beklenen"`
}

func loadGolden(t *testing.T) goldenFile {
	t.Helper()
	data, err := os.ReadFile("testdata/golden.json")
	if err != nil {
		t.Fatal(err)
	}
	var g goldenFile
	if err := json.Unmarshal(data, &g); err != nil {
		t.Fatal(err)
	}
	return g
}

// sameJSON compares two JSON documents as values (key order and spacing ignored).
func sameJSON(t *testing.T, got any, want json.RawMessage) bool {
	t.Helper()
	raw, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	var a, b any
	if err := json.Unmarshal(raw, &a); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(want, &b); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(a, b) {
		t.Errorf("mismatch\n got: %s\nwant: %s", raw, want)
		return false
	}
	return true
}

func (c riskCase) run(t *testing.T) {
	hour := NoHour
	if c.Hour != nil {
		hour = *c.Hour
	}
	road := model.Road{ID: c.Road.ID, Type: c.Road.Type, MaxAltitudeM: c.Road.MaxAltitudeM, Status: c.Road.Status}
	got, err := Assess(road, c.Weather, hour)
	if err != nil {
		t.Fatalf("%+v: %v", c.Road, err)
	}
	sameJSON(t, got, c.Expected)
}

func TestGoldenSeedRoadsAllHours(t *testing.T) {
	g := loadGolden(t)
	if len(g.SeedRisk) < 2000 {
		t.Fatalf("golden too small: %d", len(g.SeedRisk))
	}
	for _, c := range g.SeedRisk {
		c.run(t)
		if t.Failed() {
			t.Fatalf("first failure: road %s hour %v weather %+v", c.Road.ID, c.Hour, c.Weather)
		}
	}
}

func TestGoldenSyntheticGrid(t *testing.T) {
	g := loadGolden(t)
	for i, c := range g.Synthetic {
		c.run(t)
		if t.Failed() {
			t.Fatalf("case %d: %+v hour=%v weather=%+v", i, c.Road, c.Hour, c.Weather)
		}
	}
}

func TestGoldenParseHour(t *testing.T) {
	for _, c := range loadGolden(t).ParseHour {
		h, ok := ParseHour(c.Input)
		if ok != (c.Expected != nil) || (ok && h != *c.Expected) {
			t.Errorf("ParseHour(%q) = %d,%v; legacy %v", c.Input, h, ok, c.Expected)
		}
	}
}

func TestGoldenDistrictKey(t *testing.T) {
	for _, c := range loadGolden(t).DistrictKey {
		if got := DistrictKey(c.Input); got != c.Expected {
			t.Errorf("DistrictKey(%q) = %q; legacy %q", c.Input, got, c.Expected)
		}
	}
}

func TestGoldenDistrictMatch(t *testing.T) {
	g := loadGolden(t)
	for _, c := range g.DistrictMatch {
		got, ok := MatchDistrict(c.Input, g.Districts)
		if ok != (c.Expected != nil) || (ok && got != *c.Expected) {
			t.Errorf("MatchDistrict(%q) = %q,%v; legacy %v", c.Input, got, ok, c.Expected)
		}
	}
}

func TestGoldenHourTexts(t *testing.T) {
	for _, c := range loadGolden(t).Texts {
		if HourText(c.Hour) != c.Text || TimeText(c.Hour) != c.Time {
			t.Errorf("hour %d: %s / %s; legacy %s / %s", c.Hour, HourText(c.Hour), TimeText(c.Hour), c.Text, c.Time)
		}
	}
}

func TestGoldenNightHours(t *testing.T) {
	for _, c := range loadGolden(t).Night {
		if IsNightHour(c.Hour) != c.Night {
			t.Errorf("IsNightHour(%d) != %v", c.Hour, c.Night)
		}
	}
}

func TestGoldenRulesDescription(t *testing.T) {
	sameJSON(t, RulesDescriptionOfficial(), loadGolden(t).Rules)
}

func TestGoldenWeatherFile(t *testing.T) {
	for i, c := range loadGolden(t).WeatherFile {
		records, err := ParseWeatherFile(c.Input)
		if c.Error != "" {
			if err == nil || err.Error() != c.Error {
				t.Errorf("case %d: error %v; legacy %q", i, err, c.Error)
			}
			continue
		}
		if err != nil {
			t.Errorf("case %d: %v", i, err)
			continue
		}
		raw, _ := json.Marshal(records)
		want, _ := json.Marshal(c.Records)
		var a, b []map[string]any
		_ = json.Unmarshal(raw, &a)
		_ = json.Unmarshal(want, &b)
		if len(a) != len(b) {
			t.Errorf("case %d: %d records; legacy %d", i, len(a), len(b))
			continue
		}
		for j := range a {
			for _, k := range []string{"ilce", "saat", "zaman", "kar_cm", "ruzgar_kmh", "sicaklik_c"} {
				if !reflect.DeepEqual(a[j][k], b[j][k]) {
					t.Errorf("case %d rec %d key %s: %v vs %v", i, j, k, a[j][k], b[j][k])
				}
			}
		}
	}
}
