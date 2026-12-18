package intent

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/tetha42/code-night/backend/internal/agent/language"
)

// Port of the assertions of legacy ajan/test/cozumle.test.js. The question table
// (legacy TABLO) lives in testdata/legacy_question_table.json: [question, expected, selectedHour?]
// with expected keys n intent · s hour · k source id · a vehicle · y roads · i requested intent · v min assumptions.

type expected struct {
	Intent    *string  `json:"n"`
	Hour      *int     `json:"s"`
	Source    *string  `json:"k"`
	Vehicle   *string  `json:"a"`
	Roads     []string `json:"y"`
	Requested any      `json:"i"` // string or null; key presence matters
	MinAssume *int     `json:"v"`
}

func TestLegacyQuestionTable(t *testing.T) {
	raw, err := os.ReadFile("testdata/legacy_question_table.json")
	if err != nil {
		t.Fatal(err)
	}
	var rows [][]json.RawMessage
	if err := json.Unmarshal(raw, &rows); err != nil {
		t.Fatal(err)
	}
	if len(rows) < 40 {
		t.Fatalf("table must have at least 40 questions, has %d", len(rows))
	}
	for _, row := range rows {
		var question string
		var want expected
		var selected *int
		_ = json.Unmarshal(row[0], &question)
		_ = json.Unmarshal(row[1], &want)
		var hasRequested map[string]json.RawMessage
		_ = json.Unmarshal(row[1], &hasRequested)
		if len(row) > 2 {
			_ = json.Unmarshal(row[2], &selected)
		}
		got := Resolve(question, loadContext(t, selected))
		label := question
		if want.Intent != nil && got.Intent != *want.Intent {
			t.Errorf("%s: intent %q, want %q (missing: %v)", label, got.Intent, *want.Intent, got.Missing)
		}
		if want.Hour != nil && (got.Hour == nil || *got.Hour != *want.Hour) {
			t.Errorf("%s: hour %v, want %d", label, got.Hour, *want.Hour)
		}
		if want.Source != nil && (got.Source == nil || got.Source.ID != *want.Source) {
			t.Errorf("%s: source %v, want %s", label, got.Source, *want.Source)
		}
		if want.Vehicle != nil && got.Vehicle != *want.Vehicle {
			t.Errorf("%s: vehicle %q, want %q", label, got.Vehicle, *want.Vehicle)
		}
		if want.Roads != nil && !reflect.DeepEqual(got.RoadIDs, want.Roads) {
			t.Errorf("%s: roads %v, want %v", label, got.RoadIDs, want.Roads)
		}
		if _, ok := hasRequested["i"]; ok {
			var wantReq *string
			_ = json.Unmarshal(hasRequested["i"], &wantReq)
			if !reflect.DeepEqual(got.RequestedIntent, wantReq) {
				t.Errorf("%s: requested intent %v, want %v", label, deref(got.RequestedIntent), deref(wantReq))
			}
		}
		if want.MinAssume != nil && len(got.Assumptions) < *want.MinAssume {
			t.Errorf("%s: assumptions %v, want at least %d", label, got.Assumptions, *want.MinAssume)
		}
		if got.Intent == Unclear && len(got.Missing) == 0 {
			t.Errorf("%s: unclear but nothing reported missing", label)
		}
	}
}

func deref(s *string) string {
	if s == nil {
		return "<nil>"
	}
	return *s
}

func resolve(t *testing.T, q string) Resolution { return Resolve(q, loadContext(t, nil)) }

func TestMinutesRoundDownToTheHour(t *testing.T) {
	c := resolve(t, "Taşlıyamaç'tan 17:30'da ambulans")
	if c.HourText == nil || *c.HourText != "17:00" {
		t.Fatalf("hour text %v", c.HourText)
	}
	found := false
	for _, a := range c.Assumptions {
		found = found || (strings.Contains(a, "17:30") && strings.Contains(a, "17:00"))
	}
	if !found {
		t.Errorf("assumptions %v", c.Assumptions)
	}
}

func TestVehicleAssumptionRules(t *testing.T) {
	if c := resolve(t, "Ovacık'tan saat 5'te hastaneye"); !strings.Contains(strings.Join(c.Assumptions, "|"), "4x4") {
		t.Errorf("default vehicle must be mentioned: %v", c.Assumptions)
	}
	if c := resolve(t, "saat 7'de hangi yollar kapalı?"); len(c.Assumptions) != 0 {
		t.Errorf("closed-roads question must not assume a vehicle: %v", c.Assumptions)
	}
}

func TestTargetAndTypoNotes(t *testing.T) {
	c := resolve(t, "Tatvan merkezden Kuşkonağı'na saat 8 ambulans")
	if c.Target == nil || c.Target.ID != "K16" || !strings.Contains(strings.Join(c.Assumptions, "|"), "EN YAKIN") {
		t.Errorf("target note: %+v %v", c.Target, c.Assumptions)
	}
	c = resolve(t, "Kartalkya'dan gece 2'de dört çeker")
	if !strings.Contains(strings.Join(c.Assumptions, "|"), "Kartalkaya") {
		t.Errorf("typo note: %v", c.Assumptions)
	}
}

func TestArrayShapeAndInvalidHour(t *testing.T) {
	ctx := loadContext(t, nil)
	ctx.Settlements = []language.Settlement{{ID: "K06", Name: "Taşlıyamaç", Kind: "koy"}}
	if c := Resolve("Taşlıyamaç'tan saat 10", ctx); c.Source == nil || c.Source.ID != "K06" {
		t.Errorf("array settlements: %+v", c)
	}
	c := resolve(t, "Taşlıyamaç'tan saat 25:00'te ambulans")
	if c.Intent != Unclear || !strings.Contains(strings.Join(c.Missing, "|"), "25") {
		t.Errorf("invalid hour: %+v", c)
	}
}

func TestResolveIsPure(t *testing.T) {
	ctx := loadContext(t, nil)
	a := Resolve(ExampleQuestion, ctx)
	b := Resolve(ExampleQuestion, ctx)
	if !reflect.DeepEqual(a, b) {
		t.Error("same question must give the same resolution")
	}
}

func TestFindRoadIDsAndVehicleAssertions(t *testing.T) {
	if got := FindRoadIDs(language.Simplify("Y12 ve y 4 ile 30 nolu yol")); !reflect.DeepEqual(got, []string{"Y12", "Y04", "Y30"}) {
		t.Errorf("road ids %v", got)
	}
	if got := FindRoadIDs(language.Simplify("saat 10")); len(got) != 0 {
		t.Errorf("road ids %v", got)
	}
	if v := FindVehicle(language.Simplify("standart değil ambulans")); v.Vehicle != Vehicle4x4 || v.Assumption == "" {
		t.Errorf("both vehicles: %+v", v)
	}
}

func TestBuildFromModelLegacyAssertions(t *testing.T) {
	ctx := loadContext(t, nil)
	nine := 9
	ctx.DefaultHour = &nine
	res, err := BuildFromModel(map[string]any{"niyet": "rota", "saat": float64(10), "kaynak_id": "K06", "arac": "4x4", "yol_id": ""}, ctx)
	if err != nil || res.Method != MethodLLM || res.Source.Name != "Taşlıyamaç" || *res.HourText != "10:00" {
		t.Fatalf("valid output: %+v %v", res, err)
	}
	if diff := Diff(&res, ptr(Resolve(ExampleQuestion, loadContext(t, nil)))); len(diff) != 0 {
		t.Errorf("LLM and rule resolutions differ: %v", diff)
	}
	res, _ = BuildFromModel(map[string]any{"niyet": "rota", "saat": float64(-1), "kaynak_id": "K07", "arac": "", "yol_id": ""}, ctx)
	if *res.Hour != 9 || res.Vehicle != "4x4" || len(res.Assumptions) != 2 {
		t.Errorf("defaults: %+v", res)
	}
	for _, c := range []struct {
		raw  any
		part string
	}{
		{map[string]any{"niyet": "rota", "saat": 10.0, "kaynak_id": "K99", "arac": "4x4"}, "K99"},
		{map[string]any{"niyet": "rota", "saat": 25.0, "kaynak_id": "K06", "arac": "4x4"}, "saat"},
		{map[string]any{"niyet": "rota", "saat": 10.0, "kaynak_id": "K06", "arac": "tır"}, "araç"},
		{map[string]any{"niyet": "yol_durumu", "saat": 5.0, "yol_id": "Y99"}, "Y99"},
		{map[string]any{"niyet": "uçuş", "saat": 5.0}, "niyet"},
		{map[string]any{"niyet": "rota", "saat": 10.0, "kaynak_id": "", "arac": "4x4"}, "kaynak"},
		{nil, "nesne"},
	} {
		if _, err := BuildFromModel(c.raw, ctx); err == nil || !strings.Contains(err.Error(), c.part) {
			t.Errorf("BuildFromModel(%v) error = %v, want it to mention %q", c.raw, err, c.part)
		}
	}
}

func ptr[T any](v T) *T { return &v }

func TestHelpTextMentionsMissingAndExample(t *testing.T) {
	text := HelpText(resolve(t, "merhaba"))
	if !strings.Contains(text, "anlaşılamadı") || !strings.Contains(text, ExampleQuestion) {
		t.Errorf("help text: %q", text)
	}
}

func TestResolutionJSONUsesEmptyArrays(t *testing.T) {
	raw, _ := json.Marshal(resolve(t, "merhaba"))
	for _, key := range []string{`"yollar":[]`, `"varsayimlar":[]`, `"eksik":[`, `"istenen_niyet":null`} {
		if !strings.Contains(string(raw), key) {
			t.Errorf("%s missing in %s", key, raw)
		}
	}
}

func FuzzResolve(f *testing.F) {
	ctx := loadContext(f, nil)
	for _, seed := range []string{"", ExampleQuestion, "y1 y2 y3 açık mı", "K06 saat 99:99", "\xff\xfe", "Y-", "merkezden köyünden", "hangi köyler hastanesiz"} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, question string) {
		res := Resolve(question, ctx)
		if res.Assumptions == nil || res.Missing == nil || res.RoadIDs == nil {
			t.Fatal("slices must never be nil")
		}
		if _, err := json.Marshal(res); err != nil {
			t.Fatal(err)
		}
		_ = HelpText(res)
	})
}

func FuzzBuildFromModel(f *testing.F) {
	ctx := loadContext(f, nil)
	f.Add(`{"niyet":"rota","saat":10,"kaynak_id":"K06"}`)
	f.Add(`[1,2]`)
	f.Add(`{"niyet":null}`)
	f.Fuzz(func(t *testing.T, data string) {
		_, _ = BuildFromModelJSON([]byte(data), ctx)
	})
}
