package rationale

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"

	"github.com/tetha42/code-night/backend/internal/agent/intent"
)

type goldenFile struct {
	Engines map[string]json.RawMessage `json:"engines"`
	Cases   []struct {
		C      intent.Resolution `json:"c"`
		Engine json.RawMessage   `json:"engine"`
		Hava   *WeatherState     `json:"hava"`
		Out    Answer            `json:"out"`
	} `json:"cases"`
	Checks []struct {
		Engine json.RawMessage `json:"engine"`
		Texts  []string        `json:"texts"`
		Soru   *string         `json:"soru"`
		Out    NumberCheck     `json:"out"`
	} `json:"checks"`
	Parse []struct {
		In  string `json:"in"`
		Out struct {
			Numbers []struct {
				Text  string  `json:"metin"`
				Value float64 `json:"deger"`
			} `json:"sayilar"`
			IDs []string `json:"kimlikler"`
		} `json:"out"`
	} `json:"parse"`
	Weather []struct {
		Kind   string        `json:"kind"`
		Alindi string        `json:"alindi"`
		Simdi  int64         `json:"simdi"`
		H      *WeatherState `json:"h"`
		Out    string        `json:"out"`
		Text   string        `json:"text"`
		Line   *string       `json:"line"`
	} `json:"weather"`
	Pieces []struct {
		Y     RoadRisk `json:"y"`
		Arac  string   `json:"arac"`
		Tanim string   `json:"tanim"`
		Skor  string   `json:"skor"`
		Neden string   `json:"neden"`
		Etki  string   `json:"etki"`
	} `json:"pieces"`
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

// resolveEngine finds the raw engine JSON of a case: a key into engines, or inline.
func (g goldenFile) rawEngine(t *testing.T, ref json.RawMessage) json.RawMessage {
	t.Helper()
	var key string
	if json.Unmarshal(ref, &key) == nil {
		raw, ok := g.Engines[key]
		if !ok {
			t.Fatalf("unknown engine %q", key)
		}
		return raw
	}
	return ref
}

func TestWriteAnswerMatchesLegacy(t *testing.T) {
	g := loadGolden(t)
	if len(g.Cases) < 600 {
		t.Fatalf("golden too small: %d cases", len(g.Cases))
	}
	for i, c := range g.Cases {
		var engine Engine
		if string(c.Engine) != "null" {
			var err error
			engine, err = EngineFromJSON(c.C.Intent, g.rawEngine(t, c.Engine))
			if err != nil {
				t.Fatalf("case %d: %v", i, err)
			}
		}
		got := WriteAnswer(c.C, engine, c.Hava)
		if !reflect.DeepEqual(got, c.Out) {
			t.Errorf("case %d (%s %v/%s/%v)\n got  %q\n want %q\n got  %q\n want %q", i, c.C.Intent, c.C.Source, c.C.Vehicle, c.C.Hour,
				got.Text, c.Out.Text, got.Rationale, c.Out.Rationale)
		}
	}
}

func TestCheckNumbersMatchesLegacy(t *testing.T) {
	g := loadGolden(t)
	if len(g.Checks) < 150 {
		t.Fatalf("golden too small: %d checks", len(g.Checks))
	}
	foreign := 0
	for i, c := range g.Checks {
		question := ""
		if c.Soru != nil {
			question = *c.Soru
		}
		got, err := CheckNumbersJSON(c.Texts, g.rawEngine(t, c.Engine), question)
		if err != nil {
			t.Fatal(err)
		}
		if !got.Valid {
			foreign++
		}
		if !reflect.DeepEqual(got, c.Out) {
			t.Errorf("check %d: got %+v, want %+v", i, got, c.Out)
		}
	}
	if foreign < 20 {
		t.Errorf("mutated texts should be rejected often, only %d were", foreign)
	}
}

func TestParseTextMatchesLegacy(t *testing.T) {
	for _, c := range loadGolden(t).Parse {
		got := ParseText(c.In)
		if len(got.Numbers) != len(c.Out.Numbers) || !reflect.DeepEqual(append([]string{}, got.IDs...), append([]string{}, c.Out.IDs...)) {
			t.Errorf("ParseText(%q) = %+v, want %+v", c.In, got, c.Out)
			continue
		}
		for i, n := range c.Out.Numbers {
			if got.Numbers[i].Text != n.Text || got.Numbers[i].Value != n.Value {
				t.Errorf("ParseText(%q)[%d] = %+v, want %+v", c.In, i, got.Numbers[i], n)
			}
		}
	}
}

func TestWeatherTextsMatchLegacy(t *testing.T) {
	for _, c := range loadGolden(t).Weather {
		switch c.Kind {
		case "age":
			if got := AgeText(c.Alindi, c.Simdi); got != c.Out {
				t.Errorf("AgeText(%q) = %q, want %q", c.Alindi, got, c.Out)
			}
		case "state":
			if got := WeatherText(c.H); got != c.Text {
				t.Errorf("WeatherText(%+v) = %q, want %q", c.H, got, c.Text)
			}
			want := ""
			if c.Line != nil {
				want = *c.Line
			}
			if got := WeatherLine(c.H); got != want {
				t.Errorf("WeatherLine(%+v) = %q, want %q", c.H, got, want)
			}
		}
	}
}

func TestRoadSentencePiecesMatchLegacy(t *testing.T) {
	for _, c := range loadGolden(t).Pieces {
		if got := RoadDescription(c.Y); got != c.Tanim {
			t.Errorf("RoadDescription = %q, want %q", got, c.Tanim)
		}
		if got := ScoreExplanation(c.Y); got != c.Skor {
			t.Errorf("ScoreExplanation = %q, want %q", got, c.Skor)
		}
		if got := StatusReason(c.Y); got != c.Neden {
			t.Errorf("StatusReason = %q, want %q", got, c.Neden)
		}
		if got := VehicleEffect(c.Y, c.Arac); got != c.Etki {
			t.Errorf("VehicleEffect = %q, want %q", got, c.Etki)
		}
	}
}
