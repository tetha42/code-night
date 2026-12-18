package rationale

import (
	"encoding/json"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"github.com/tetha42/code-night/backend/internal/agent/intent"
)

// Port of the assertions of legacy ajan/test/gerekce.test.js. The engine data
// comes from golden.json (computed by the legacy fake core with the real rules).

var current = &WeatherState{Kind: WeatherCurrent}

func (g goldenFile) engine(t *testing.T, key string, kind string) (Engine, json.RawMessage) {
	t.Helper()
	raw, ok := g.Engines[key]
	if !ok {
		t.Fatalf("engine %q missing from golden", key)
	}
	e, err := EngineFromJSON(kind, raw)
	if err != nil {
		t.Fatal(err)
	}
	return e, raw
}

func routeCase(id, name, vehicle string, hour int, extra ...string) intent.Resolution {
	return intent.Resolution{Intent: intent.Route, Hour: &hour, Source: &intent.Place{ID: id, Name: name}, Vehicle: vehicle,
		RoadIDs: []string{}, Assumptions: extra, Missing: []string{}}
}

func allText(a Answer) []string { return append([]string{a.Text}, a.Rationale...) }

func mustMatch(t *testing.T, pattern, text string) {
	t.Helper()
	if !regexp.MustCompile(pattern).MatchString(text) {
		t.Errorf("%q does not match /%s/", text, pattern)
	}
}

func anyLine(lines []string, pred func(string) bool) bool {
	for _, l := range lines {
		if pred(l) {
			return true
		}
	}
	return false
}

func validNumbers(t *testing.T, texts []string, raw json.RawMessage) {
	t.Helper()
	check, err := CheckNumbersJSON(texts, raw, "")
	if err != nil || !check.Valid {
		t.Errorf("invented values %v (err %v)", check.Foreign, err)
	}
}

func TestRouteTaslıyamacMutki(t *testing.T) {
	g := loadGolden(t)
	e, raw := g.engine(t, "rota|K06|4x4|10", intent.Route)
	a := WriteAnswer(routeCase("K06", "Taşlıyamaç", "4x4", 10), e, current)
	mustMatch(t, `^Mutki, 17 birim maliyetle ulaşılır`, a.Text)
	if !strings.Contains(a.Text, "Taşlıyamaç'tan saat 10:00'da") {
		t.Errorf("suffixes: %s", a.Text)
	}
	if !reflect.DeepEqual(a.Route, []string{"Y18", "Y17"}) {
		t.Errorf("route %v", a.Route)
	}
	if !strings.HasPrefix(a.Rationale[0], "Y18 (Taşlıyamaç–Kayalıdere") {
		t.Errorf("first line must follow the travel direction: %s", a.Rationale[0])
	}
	if !anyLine(a.Rationale, func(l string) bool { return strings.Contains(l, "olmasaydı da en kısa rota buydu") }) {
		t.Error("ideal comparison line missing")
	}
	validNumbers(t, allText(a), raw)
}

func TestRouteK08RiskyRoadAndIdeal(t *testing.T) {
	g := loadGolden(t)
	e, raw := g.engine(t, "rota|K08|4x4|10", intent.Route)
	a := WriteAnswer(routeCase("K08", "Sarıçiçek", "4x4", 10), e, current)
	if !reflect.DeepEqual(a.Route, []string{"Y19", "Y18", "Y17"}) {
		t.Errorf("route %v", a.Route)
	}
	for _, line := range a.Rationale {
		switch {
		case strings.HasPrefix(line, "Y19"):
			mustMatch(t, `riskli \(skor \d`, line)
			mustMatch(t, `× 1,5 = 12`, line)
		case strings.HasPrefix(line, "Y20"):
			mustMatch(t, `en kısa rotada; 4x4 geçebilir ama ×1,5 maliyetle başka rota daha ucuz kaldı`, line)
		}
	}
	if !anyLine(a.Rationale, func(l string) bool { return strings.Contains(l, "en kısa rota Y20 ile Mutki olurdu (22 km)") }) {
		t.Error("ideal route line missing")
	}
	validNumbers(t, allText(a), raw)
}

func TestRouteUnreachableK03(t *testing.T) {
	g := loadGolden(t)
	e, raw := g.engine(t, "rota|K03|4x4|7", intent.Route)
	a := WriteAnswer(routeCase("K03", "Çatakbaşı", "4x4", 7), e, current)
	mustMatch(t, `^ULAŞILAMAZ: Çatakbaşı'ndan saat 07:00'de`, a.Text)
	if len(a.Route) != 0 {
		t.Errorf("route %v", a.Route)
	}
	for _, id := range []string{"Y09", "Y10", "Y12"} {
		if !anyLine(a.Rationale, func(l string) bool { return strings.HasPrefix(l, id) && strings.Contains(l, "dışarı çıkan") }) {
			t.Errorf("%s border line missing", id)
		}
	}
	for _, l := range a.Rationale {
		if strings.HasPrefix(l, "Y12") {
			mustMatch(t, `elle kapatıldı \(hava hesabı: skor \d`, l)
		}
	}
	validNumbers(t, allText(a), raw)
}

func TestRouteStandardUnreachableSuggests4x4AndHospitalCenter(t *testing.T) {
	g := loadGolden(t)
	e, _ := g.engine(t, "rota|K03|standart|10", intent.Route)
	a := WriteAnswer(routeCase("K03", "Çatakbaşı", "standart", 10), e, current)
	if !strings.HasPrefix(a.Text, "ULAŞILAMAZ") || !anyLine(a.Rationale, func(l string) bool { return strings.Contains(l, "4x4 için yeniden sorun") }) {
		t.Errorf("standard vehicle advice missing: %v", a)
	}
	e, _ = g.engine(t, "rota|TAT|4x4|10", intent.Route)
	a = WriteAnswer(routeCase("TAT", "Tatvan", "4x4", 10), e, current)
	mustMatch(t, `hastaneli bir ilçe merkezi.*maliyet 0`, a.Text)
	if len(a.Route) != 0 {
		t.Errorf("route %v", a.Route)
	}
}

func TestAssumptionsAreAppendedLast(t *testing.T) {
	g := loadGolden(t)
	e, _ := g.engine(t, "rota|K06|4x4|10", intent.Route)
	a := WriteAnswer(routeCase("K06", "Taşlıyamaç", "4x4", 10, "Araç belirtilmedi: ambulans (4x4) varsayıldı."), e, current)
	if last := a.Rationale[len(a.Rationale)-1]; last != "Varsayım: Araç belirtilmedi: ambulans (4x4) varsayıldı." {
		t.Errorf("last line %q", last)
	}
}

func TestRoadStatusAnswers(t *testing.T) {
	g := loadGolden(t)
	e, _ := g.engine(t, "risk|5", intent.RoadStatus)
	h5 := 5
	y12 := "Y12"
	a := WriteAnswer(intent.Resolution{Intent: intent.RoadStatus, Hour: &h5, RoadID: &y12, RoadIDs: []string{"Y12"}, Vehicle: "4x4"}, e, current)
	mustMatch(t, `^Y12 \(Kuşkonağı–Çatakbaşı\) saat 05:00'te KAPALI: hiçbir araç geçemez`, a.Text)
	mustMatch(t, `elle kapatıldı`, a.Rationale[0])

	e, _ = g.engine(t, "risk|4", intent.RoadStatus)
	h4 := 4
	a = WriteAnswer(intent.Resolution{Intent: intent.RoadStatus, Hour: &h4, RoadID: &y12, RoadIDs: []string{"Y12", "Y14", "Y16"}, Vehicle: "4x4"}, e, current)
	mustMatch(t, `Y12 kapalı, Y14 \S+, Y16 \S+`, a.Text)
	if len(a.Rationale) != 3 {
		t.Errorf("rationale lines %d", len(a.Rationale))
	}
}

func TestClosedRoadsAndVillages(t *testing.T) {
	g := loadGolden(t)
	e, raw := g.engine(t, "risk|7", intent.ClosedRoads)
	h7 := 7
	a := WriteAnswer(intent.Resolution{Intent: intent.ClosedRoads, Hour: &h7, Vehicle: "4x4"}, e, current)
	for _, road := range e.Risk.Roads {
		if road.Status != "acik" && !anyLine(a.Rationale, func(l string) bool { return strings.HasPrefix(l, road.ID) }) {
			t.Errorf("%s has no justification", road.ID)
		}
	}
	validNumbers(t, allText(a), raw)

	e, raw = g.engine(t, "koy|standart|10", intent.UnreachableVills)
	h10 := 10
	a = WriteAnswer(intent.Resolution{Intent: intent.UnreachableVills, Hour: &h10, Vehicle: "standart"}, e, current)
	for _, id := range []string{"K03", "K04", "K08", "K10", "K12", "K15", "K16"} {
		if !strings.Contains(a.Text, "("+id+")") {
			t.Errorf("%s missing from %s", id, a.Text)
		}
	}
	mustMatch(t, `16 köyden 7 tanesi`, a.Text)
	if !anyLine(a.Rationale, func(l string) bool { return strings.Contains(l, "tarafı kopuk") }) {
		t.Error("border explanation missing")
	}
	validNumbers(t, allText(a), raw)
}

func TestUnclearAnswerIsHelpText(t *testing.T) {
	a := WriteAnswer(intent.Resolution{Intent: intent.Unclear, Missing: []string{"çıkış yeri"}}, Engine{}, nil)
	mustMatch(t, `anlaşılamadı — eksik: çıkış yeri`, a.Text)
	if len(a.Route) != 0 || len(a.Rationale) != 0 {
		t.Errorf("%+v", a)
	}
}

func TestWeatherSentences(t *testing.T) {
	now := int64(1800009000000) // 2027-01-15T10:30:00Z
	ten, nine := 10, 9
	if WeatherText(current) != "güncel" || WeatherLine(current) != "" {
		t.Error("current weather")
	}
	h := &WeatherState{Kind: WeatherLastKnown, DataHour: &ten, RequestedHour: &ten, ReceivedAt: "2027-01-15T10:26:00Z", NowMillis: &now}
	if got := WeatherText(h); got != "son bilinen (10:00 verisi, 4 dk önce alındı; hava servisine ulaşılamadı)" {
		t.Errorf("last known: %s", got)
	}
	h = &WeatherState{Kind: WeatherLastKnown, DataHour: &nine, RequestedHour: &ten, ReceivedAt: "2027-01-15T08:30:00Z", NowMillis: &now, Reason: "x"}
	if got := WeatherText(h); got != "son bilinen (09:00 verisi — 10:00 için kayıt yoktu, 2 sa önce alındı; x)" {
		t.Errorf("other hour: %s", got)
	}
	mustMatch(t, `^yok \(hava hiç alınamadı; yalnız kayıtlı yol durumları`, WeatherText(&WeatherState{Kind: WeatherNone}))
	if AgeText("2027-01-15T10:29:40Z", now) != "az önce alındı" || AgeText("2027-01-13T10:30:00Z", now) != "2 gün önce alındı" {
		t.Error("age text")
	}
}

func TestCheckNumbersAssertions(t *testing.T) {
	g := loadGolden(t)
	_, raw := g.engine(t, "rota|K08|4x4|10", intent.Route)
	check := func(texts []string, question string) NumberCheck {
		c, err := CheckNumbersJSON(texts, raw, question)
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
	if c := check([]string{"Mutki, 29 birim maliyetle ulaşılır. 4x4 araç Y19'u ×1,5 maliyetle kullanır (8 × 1,5 = 12); saat 10:00."}, "Sarıçiçek'ten saat 10"); !c.Valid {
		t.Errorf("valid text rejected: %v", c.Foreign)
	}
	if c := check([]string{"Mutki, 27,5 birim maliyetle ulaşılır."}, ""); c.Valid || !reflect.DeepEqual(c.Foreign, []string{"27,5"}) {
		t.Errorf("invented number: %+v", c)
	}
	if c := check([]string{"Rota Y19 → Y31 → K99 üzerinden."}, ""); !reflect.DeepEqual(c.Foreign, []string{"Y31", "K99"}) {
		t.Errorf("invented ids: %+v", c)
	}
	if !check([]string{"Saat 17:30 sorusu 17:00 verisiyle cevaplandı."}, "saat 17:30").Valid ||
		!check([]string{"Y19 1.980 m rakımda."}, "").Valid || check([]string{"Y19 1.985 m rakımda."}, "").Valid {
		t.Error("question numbers / thousands dots")
	}
}

func TestParseTextAndEngineValues(t *testing.T) {
	r := ParseText("Y18 ve K06: 16,5 km, ×1,5, 4×4, 10:00, -12 °C")
	if !reflect.DeepEqual(r.IDs, []string{"Y18", "K06"}) {
		t.Errorf("ids %v", r.IDs)
	}
	var values []float64
	for _, n := range r.Numbers {
		values = append(values, n.Value)
	}
	if !reflect.DeepEqual(values, []float64{16.5, 1.5, 10, 0, 12}) {
		t.Errorf("values %v", values)
	}
	if _, ok := EngineValues(map[string]any{"yollar": []any{"a", "b", "c"}}, "").Numbers[3]; !ok {
		t.Error("array length must be an allowed number")
	}
}

func TestRoadSentencePieces(t *testing.T) {
	y := RoadRisk{ID: "Y20", StartName: "Mutki", EndName: "Sarıçiçek", Type: "stabilize", LengthKm: 22, Score: 3,
		Reasons: []string{"stabilize yol +1", "kar 24 cm +1", "rakım 1990 m +1"}, Status: "riskli"}
	if got := RoadDescription(y); got != "Y20 (Mutki–Sarıçiçek, stabilize, 22 km)" {
		t.Error(got)
	}
	if got := ScoreExplanation(y); got != "skor 3: stabilize yol +1, kar 24 cm +1, rakım 1990 m +1" {
		t.Error(got)
	}
	if ScoreExplanation(RoadRisk{Score: 0}) != "skor 0" {
		t.Error("empty reasons")
	}
	mustMatch(t, `^4x4 \(ambulans\) geçebilir, uzunluğu ×1,5 sayılır`, VehicleEffect(y, "4x4"))
	mustMatch(t, `^standart araç geçemez`, VehicleEffect(y, "standart"))
	if VehicleEffect(RoadRisk{Status: "kapali"}, "4x4") != "hiçbir araç geçemez" || VehicleEffect(RoadRisk{Status: "acik"}, "standart") != "her araç geçebilir" {
		t.Error("open/closed effect")
	}
	manual := RoadRisk{Score: 1, Reasons: []string{"kar 12 cm +1"}, ComputedStatus: "acik", ManualStatus: "riskli", Status: "riskli"}
	if got := StatusReason(manual); got != "elle riskli işaretlendi (hava hesabı: skor 1: kar 12 cm +1 → açık)" {
		t.Error(got)
	}
}

func TestTemplateNeverInventsNumbers(t *testing.T) {
	g := loadGolden(t)
	checked := 0
	for i, c := range g.Cases {
		if c.C.Intent == intent.Unclear || string(c.Engine) == "null" {
			continue
		}
		raw := g.rawEngine(t, c.Engine)
		e, err := EngineFromJSON(c.C.Intent, raw)
		if err != nil {
			t.Fatal(err)
		}
		a := WriteAnswer(c.C, e, c.Hava)
		check, err := CheckNumbersJSON(allText(a), raw, "")
		if err != nil {
			t.Fatal(err)
		}
		unknownRoad := c.C.RoadID != nil && *c.C.RoadID == "Y77" // deliberate "not found" case
		staleWeather := c.Hava != nil && c.Hava.Kind != WeatherCurrent
		if !check.Valid && len(c.C.Assumptions) == 0 && !unknownRoad && !staleWeather {
			t.Errorf("case %d (%s): invented %v", i, c.C.Intent, check.Foreign)
		}
		checked++
	}
	if checked < 500 {
		t.Errorf("only %d cases checked", checked)
	}
}

func FuzzParseTextAndAges(f *testing.F) {
	for _, s := range []string{"", "1.234.567,89 4x4 Y12 K99 ×1,5", "\xff\x00", "9999999999999999999999", "x1x2x3", "1.234.5678"} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, text string) {
		ParseText(text)
		AgeText(text, 0)
		CheckNumbers([]string{text}, map[string]any{"a": []any{text}}, text)
		WeatherText(&WeatherState{Kind: WeatherLastKnown, ReceivedAt: text})
		if _, err := CheckNumbersJSON([]string{text}, []byte(text), ""); err == nil {
			t.Log("fuzz input was valid JSON")
		}
	})
}

func FuzzEngineFromJSON(f *testing.F) {
	f.Add(`{"ulasilabilir":true,"yollar":["Y1"]}`)
	f.Add(`{"koyler":{"koyler":[]},"risk":{}}`)
	f.Add(`[]`)
	f.Fuzz(func(t *testing.T, raw string) {
		for _, kind := range []string{intent.Route, intent.RoadStatus, intent.ClosedRoads, intent.UnreachableVills} {
			e, err := EngineFromJSON(kind, []byte(raw))
			if err != nil {
				continue
			}
			res := intent.Resolution{Intent: kind, Vehicle: "standart", Assumptions: []string{}, Missing: []string{}, RoadIDs: []string{"Y1"}}
			a := WriteAnswer(res, e, &WeatherState{Kind: WeatherNone})
			if a.Route == nil || a.Rationale == nil {
				t.Fatal("answer slices must not be nil")
			}
		}
	})
}
