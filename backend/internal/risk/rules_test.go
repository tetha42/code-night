package risk

import (
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/tetha42/code-night/backend/internal/model"
)

// Ported from legacy backend/test/risk-rota.test.js (risk.js sections).

var calm = Weather{}

func road(typ string, altitude int, status string) model.Road {
	return model.Road{Type: typ, MaxAltitudeM: altitude, Status: status}
}

func componentOf(t *testing.T, w Weather, pick func(Components) int) int {
	t.Helper()
	s, err := ScoreRoad(road("asfalt", 1000, "acik"), &w, NoHour)
	if err != nil {
		t.Fatal(err)
	}
	return pick(s.Components)
}

func TestRoadTypePoints(t *testing.T) {
	for typ, want := range map[string]int{"asfalt": 0, "stabilize": 1, "toprak": 2} {
		s, err := ScoreRoad(road(typ, 1000, "acik"), &calm, NoHour)
		if err != nil || s.Components.RoadType != want || s.Total != want {
			t.Errorf("%s: %+v %v", typ, s, err)
		}
	}
	if _, err := ScoreRoad(road("beton", 1000, "acik"), &calm, NoHour); err == nil {
		t.Error("unknown road type must be an error")
	}
}

func TestSnowWindIcingThresholds(t *testing.T) {
	for _, c := range [][2]float64{{0, 0}, {9, 0}, {10, 1}, {29, 1}, {30, 2}, {49, 2}, {50, 3}, {120, 3}} {
		if got := componentOf(t, Weather{SnowCm: c[0]}, func(c Components) int { return c.Snow }); float64(got) != c[1] {
			t.Errorf("snow %v → %d", c[0], got)
		}
	}
	for _, c := range [][2]float64{{39, 0}, {40, 1}, {59, 1}, {60, 2}, {95, 2}} {
		if got := componentOf(t, Weather{WindKmh: c[0]}, func(c Components) int { return c.Wind }); float64(got) != c[1] {
			t.Errorf("wind %v → %d", c[0], got)
		}
	}
	for _, c := range [][2]float64{{0, 0}, {-9, 0}, {-9.9, 0}, {-10, 1}, {-25, 1}} {
		if got := componentOf(t, Weather{TemperatureC: c[0]}, func(c Components) int { return c.Icing }); float64(got) != c[1] {
			t.Errorf("temp %v → %d", c[0], got)
		}
	}
}

func TestAltitudeThresholdIgnoresWeather(t *testing.T) {
	for alt, want := range map[int]int{1799: 0, 1800: 1} {
		s, _ := ScoreRoad(road("asfalt", alt, "acik"), &calm, NoHour)
		if s.Components.Altitude != want {
			t.Errorf("%d m → %d", alt, s.Components.Altitude)
		}
	}
	if s, _ := ScoreRoad(road("asfalt", 2050, "acik"), nil, NoHour); s.Total != 1 {
		t.Errorf("no weather high road = %d", s.Total)
	}
}

func TestScoresAreSummed(t *testing.T) {
	s, _ := ScoreRoad(road("toprak", 2100, "acik"), &Weather{SnowCm: 80, WindKmh: 70, TemperatureC: -15}, 3)
	want := Components{RoadType: 2, Snow: 3, Wind: 2, Altitude: 1, Icing: 1, Night: 1}
	if s.Components != want || s.Total != 10 {
		t.Errorf("%+v", s)
	}
	if s, _ := ScoreRoad(road("toprak", 1900, "acik"), nil, NoHour); s.Total != 3 {
		t.Errorf("no weather = %d", s.Total)
	}
}

func TestNightRule(t *testing.T) {
	high := road("asfalt", 1800, "acik")
	for hour, want := range map[int]int{21: 0, 22: 1, 23: 1, 0: 1, 5: 1, 6: 0, 12: 0, NoHour: 0, 24: 0} {
		s, _ := ScoreRoad(high, &calm, hour)
		if s.Components.Night != want {
			t.Errorf("hour %d → %d", hour, s.Components.Night)
		}
	}
	if s, _ := ScoreRoad(road("asfalt", 1799, "acik"), &calm, 3); s.Components.Night != 0 {
		t.Error("1799 m must not score night")
	}
	s, _ := ScoreRoad(high, nil, 3)
	if s.Total != 2 || s.Components != (Components{Altitude: 1, Night: 1}) {
		t.Errorf("night without weather: %+v", s)
	}
	if !IsNightHour(22) || !IsNightHour(5) || IsNightHour(6) || IsNightHour(21) {
		t.Error("IsNightHour boundaries")
	}
}

func TestMudRule(t *testing.T) {
	soil := road("toprak", 1000, "acik")
	for temp, want := range map[float64]int{0: 0, 0.1: 1, 3: 1, -1: 0} {
		s, _ := ScoreRoad(soil, &Weather{TemperatureC: temp}, NoHour)
		if s.Components.Mud != want {
			t.Errorf("%v °C → %d", temp, s.Components.Mud)
		}
	}
	for _, typ := range []string{"asfalt", "stabilize"} {
		if s, _ := ScoreRoad(road(typ, 1000, "acik"), &Weather{TemperatureC: 5}, NoHour); s.Components.Mud != 0 {
			t.Errorf("%s mud", typ)
		}
	}
	if s, _ := ScoreRoad(soil, nil, NoHour); s.Components.Mud != 0 {
		t.Error("mud without weather")
	}
}

func TestReasonsAndRisk(t *testing.T) {
	r, _ := Assess(road("toprak", 2140, "acik"), &Weather{SnowCm: 20, WindKmh: 12, TemperatureC: 3}, 23)
	want := []string{"toprak yol +2", "kar 20 cm +1", "rakım 2140 m +1", "gece 22:00–06:00, rakım 2140 m +1", "çamur 3 °C (toprak yol) +1"}
	if !reflect.DeepEqual(r.Reasons, want) || r.Score != 6 || r.Status != "kapali" {
		t.Errorf("%+v", r)
	}
	r, _ = Assess(road("stabilize", 1840, "acik"), &Weather{SnowCm: 36, WindKmh: 48, TemperatureC: -11}, 3)
	want = []string{"stabilize yol +1", "kar 36 cm +2", "rüzgâr 48 km/s +1", "rakım 1840 m +1", "buzlanma -11 °C +1", "gece 22:00–06:00, rakım 1840 m +1"}
	if !reflect.DeepEqual(r.Reasons, want) || r.Score != 7 || r.Status != "kapali" {
		t.Errorf("%+v", r)
	}
	d := RulesDescriptionOfficial()
	if len(d.ExtraRules) != 2 || d.Points.Night != officialRules.Night {
		t.Errorf("%+v", d)
	}
}

func TestStatusFromScore(t *testing.T) {
	for score, want := range map[int]string{0: "acik", 1: "acik", 2: "acik", 3: "riskli", 4: "riskli", 5: "kapali", 6: "kapali", 9: "kapali"} {
		if got := StatusFromScore(score); got != want {
			t.Errorf("score %d → %s", score, got)
		}
	}
}

func TestEffectiveStatusTable(t *testing.T) {
	table := map[string]map[string]string{
		"acik":   {"acik": "acik", "riskli": "riskli", "kapali": "kapali"},
		"riskli": {"acik": "riskli", "riskli": "riskli", "kapali": "kapali"},
		"kapali": {"acik": "kapali", "riskli": "kapali", "kapali": "kapali"},
	}
	for manual, row := range table {
		for computed, want := range row {
			if got := EffectiveStatus(manual, computed); got != want {
				t.Errorf("%s+%s = %s", manual, computed, got)
			}
		}
	}
}

func TestManualStatusRules(t *testing.T) {
	r, _ := Assess(road("asfalt", 1000, "kapali"), &calm, NoHour)
	if r.Score != 0 || r.ComputedStatus != "acik" || r.ManualStatus != "kapali" || r.Status != "kapali" {
		t.Errorf("%+v", r)
	}
	r, _ = Assess(road("asfalt", 1000, "riskli"), &calm, NoHour)
	if r.Score != 0 || r.ComputedStatus != "acik" || r.Status != "riskli" {
		t.Errorf("%+v", r)
	}
	r, _ = Assess(road("toprak", 1000, "riskli"), &Weather{SnowCm: 50}, NoHour)
	if r.Score != 5 || r.ComputedStatus != "kapali" || r.Status != "kapali" {
		t.Errorf("%+v", r)
	}
}

func TestCountStatuses(t *testing.T) {
	if got := CountStatuses([]string{"acik", "acik"}); got != (StatusCounts{Open: 2}) {
		t.Errorf("%+v", got)
	}
}

func TestParseHourAndTexts(t *testing.T) {
	for _, in := range []string{"5", "05", "5:00", "05:00", "2027-01-15T05:00", "2027-01-15T05:00:00", " 05 "} {
		if h, ok := ParseHour(in); !ok || h != 5 {
			t.Errorf("%q → %d %v", in, h, ok)
		}
	}
	if h, _ := ParseHour("2027-01-16T01:00"); h != 1 {
		t.Error("other day must give the same hour")
	}
	for _, in := range []string{"24", "-1", "05:30", "05:00:15", "abc", "", "7.5", "123"} {
		if _, ok := ParseHour(in); ok {
			t.Errorf("%q must be invalid", in)
		}
	}
	if _, ok := ParseHourNumber(7.5); ok {
		t.Error("7.5")
	}
	if h, ok := ParseHourNumber(5); !ok || h != 5 {
		t.Error("5")
	}
	if HourText(7) != "07:00" || TimeText(23) != "2027-01-15T23:00" {
		t.Error("texts")
	}
}

func TestDistrictMatching(t *testing.T) {
	districts := []string{"Adilcevaz", "Güroymak", "Hizan", "Merkez"}
	for _, in := range []string{"Hizan", "hizan", "HİZAN", "HIZAN", " hizan "} {
		if got, _ := MatchDistrict(in, districts); got != "Hizan" {
			t.Errorf("%q → %q", in, got)
		}
	}
	for _, in := range []string{"Güroymak", "guroymak", "GÜROYMAK", "Guroymak", "gu\u0308roymak"} {
		if got, _ := MatchDistrict(in, districts); got != "Güroymak" {
			t.Errorf("%q → %q", in, got)
		}
	}
	if _, ok := MatchDistrict("Van", districts); ok {
		t.Error("Van")
	}
	if _, ok := MatchDistrict("", districts); ok {
		t.Error("empty")
	}
	if DistrictKey("Çığlı Şeşöü") != "cigli sesou" {
		t.Errorf("%q", DistrictKey("Çığlı Şeşöü"))
	}
}

func TestParseWeatherFileSeed(t *testing.T) {
	data, err := os.ReadFile("../../../data/seed/hava.json")
	if err != nil {
		t.Fatal(err)
	}
	records, err := ParseWeatherFile(data)
	if err != nil || len(records) != 168 {
		t.Fatalf("%d records, %v", len(records), err)
	}
	for _, r := range records {
		if r.District == "Hizan" && r.Hour == 5 {
			want := model.WeatherRecord{District: "Hizan", Hour: 5, Time: "2027-01-15T05:00", SnowCm: 42, WindKmh: 50, TemperatureC: -12}
			if r != want {
				t.Errorf("%+v", r)
			}
			return
		}
	}
	t.Error("Hizan 05:00 not found")
}

func TestParseWeatherFileErrors(t *testing.T) {
	good := `{"ilce":"Hizan","zaman":"2027-01-15T05:00","kar_cm":1,"ruzgar_kmh":2,"sicaklik_c":3}`
	cases := map[string]string{
		`[{"ilce":"","zaman":"2027-01-15T05:00","kar_cm":1,"ruzgar_kmh":2,"sicaklik_c":3}]`:                        "ilce",
		`[{"ilce":"H","zaman":"2027-01-15 05","kar_cm":1,"ruzgar_kmh":2,"sicaklik_c":3}]`:                          "zaman",
		`[{"ilce":"H","zaman":"2027-01-15T25:00","kar_cm":1,"ruzgar_kmh":2,"sicaklik_c":3}]`:                       "zaman",
		`[{"ilce":"H","zaman":"2027-01-15T05:00","kar_cm":"1","ruzgar_kmh":2,"sicaklik_c":3}]`:                     "kar_cm",
		`[` + good + `,` + `{"ilce":"hizan","zaman":"2027-01-15T05:00","kar_cm":1,"ruzgar_kmh":2,"sicaklik_c":3}]`: "tekrar",
		`{"kayitlar":[]}`: "dizi",
	}
	for in, want := range cases {
		_, err := ParseWeatherFile([]byte(in))
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s → %v (want %q)", in, err, want)
		}
	}
}
