package language

import (
	"encoding/json"
	"math"
	"os"
	"reflect"
	"testing"
)

const seedDir = "../../../../data/seed/"

func loadSettlements(t testing.TB) []Settlement {
	t.Helper()
	raw, err := os.ReadFile(seedDir + "yerlesimler.json")
	if err != nil {
		t.Fatal(err)
	}
	list, err := ParseSettlements(raw)
	if err != nil {
		t.Fatal(err)
	}
	return list
}

type golden struct {
	Simplify []struct{ In, Out string } `json:"simplify"`
	Hours    []struct {
		In          string   `json:"in"`
		Hour        *int     `json:"saat"`
		Assumptions []string `json:"varsayimlar"`
		Error       *string  `json:"hata"`
	} `json:"hours"`
	Settlements []struct {
		In  string `json:"in"`
		Out []struct {
			ID       string `json:"id"`
			Name     string `json:"ad"`
			Ablative bool   `json:"ayrilma"`
			Dative   bool   `json:"yonelme"`
			Distance int    `json:"uzaklik"`
			Written  string `json:"yazilan"`
		} `json:"out"`
	} `json:"settlements"`
	SuffixRaw []struct {
		Name string `json:"ad"`
		Kind string `json:"tur"`
		Out  string `json:"out"`
	} `json:"suffix"`
	HourSuffix []struct {
		Hour int    `json:"saat"`
		Out  string `json:"out"`
	} `json:"hour_suffix"`
	Numbers []struct {
		In  any    `json:"in"`
		Out string `json:"out"`
	} `json:"numbers"`
	Distance []struct {
		A, B string
		Out  int
	} `json:"distance"`
	Thresholds []struct{ N, Out int }     `json:"thresholds"`
	Status     []struct{ In, Out string } `json:"status_names"`
}

func loadGolden(t *testing.T) golden {
	t.Helper()
	raw, err := os.ReadFile("testdata/golden.json")
	if err != nil {
		t.Fatal(err)
	}
	var g golden
	if err := json.Unmarshal(raw, &g); err != nil {
		t.Fatal(err)
	}
	return g
}

func TestSimplifyMatchesLegacy(t *testing.T) {
	for _, c := range loadGolden(t).Simplify {
		if got := Simplify(c.In); got != c.Out {
			t.Errorf("Simplify(%q) = %q, want %q", c.In, got, c.Out)
		}
	}
}

func TestFindHourMatchesLegacy(t *testing.T) {
	for _, c := range loadGolden(t).Hours {
		got := FindHour(Simplify(c.In))
		if !reflect.DeepEqual(got.Hour, c.Hour) || !reflect.DeepEqual(got.Assumptions, c.Assumptions) ||
			(got.Error == "") != (c.Error == nil) || (c.Error != nil && got.Error != *c.Error) {
			t.Errorf("FindHour(%q) = %+v, want hour=%v assumptions=%v error=%v", c.In, got, c.Hour, c.Assumptions, c.Error)
		}
	}
}

func TestFindSettlementsMatchesLegacy(t *testing.T) {
	settlements := loadSettlements(t)
	for _, c := range loadGolden(t).Settlements {
		got := FindSettlements(Simplify(c.In), settlements)
		if len(got) != len(c.Out) {
			t.Errorf("FindSettlements(%q) found %d, want %d", c.In, len(got), len(c.Out))
			continue
		}
		for i, w := range c.Out {
			g := got[i]
			if g.ID != w.ID || g.Name != w.Name || g.Ablative != w.Ablative || g.Dative != w.Dative || g.Distance != w.Distance || g.Written != w.Written {
				t.Errorf("FindSettlements(%q)[%d] = %+v, want %+v", c.In, i, g, w)
			}
		}
	}
}

func TestWithSuffixMatchesLegacy(t *testing.T) {
	for _, c := range loadGolden(t).SuffixRaw {
		if got := WithSuffix(c.Name, c.Kind); got != c.Out {
			t.Errorf("WithSuffix(%q, %s) = %q, want %q", c.Name, c.Kind, got, c.Out)
		}
	}
}

func TestHourWithSuffixMatchesLegacy(t *testing.T) {
	for _, c := range loadGolden(t).HourSuffix {
		if got := HourWithSuffix(c.Hour); got != c.Out {
			t.Errorf("HourWithSuffix(%d) = %q, want %q", c.Hour, got, c.Out)
		}
	}
}

func TestFormatNumberMatchesLegacy(t *testing.T) {
	for _, c := range loadGolden(t).Numbers {
		var n float64
		switch v := c.In.(type) {
		case float64:
			n = v
		case string:
			n = map[string]float64{"NaN": math.NaN(), "Infinity": math.Inf(1), "-Infinity": math.Inf(-1), "-0": math.Copysign(0, -1)}[v]
		}
		if got := FormatNumber(n); got != c.Out {
			t.Errorf("FormatNumber(%v) = %q, want %q", c.In, got, c.Out)
		}
	}
}

func TestEditDistanceAndThresholdMatchLegacy(t *testing.T) {
	g := loadGolden(t)
	for _, c := range g.Distance {
		if got := EditDistance(c.A, c.B); got != c.Out {
			t.Errorf("EditDistance(%q, %q) = %d, want %d", c.A, c.B, got, c.Out)
		}
	}
	for _, c := range g.Thresholds {
		if got := ErrorThreshold(c.N); got != c.Out {
			t.Errorf("ErrorThreshold(%d) = %d, want %d", c.N, got, c.Out)
		}
	}
	for _, c := range g.Status {
		if got := StatusName(c.In); got != c.Out {
			t.Errorf("StatusName(%q) = %q, want %q", c.In, got, c.Out)
		}
	}
}
