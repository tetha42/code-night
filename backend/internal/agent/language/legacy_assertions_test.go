package language

import (
	"reflect"
	"testing"
)

// Ports of the helper assertions of legacy ajan/test/cozumle.test.js ("yardımcılar").

func TestGoldenIsNotEmpty(t *testing.T) {
	g := loadGolden(t)
	if len(g.Simplify) < 100 || len(g.Hours) < 300 || len(g.Settlements) < 300 || len(g.SuffixRaw) < 100 {
		t.Fatalf("golden fixture too small: %d/%d/%d/%d", len(g.Simplify), len(g.Hours), len(g.Settlements), len(g.SuffixRaw))
	}
}

func TestSimplifyLegacyAssertions(t *testing.T) {
	cases := map[string]string{
		"TAŞLIYAMAÇ'tan":  "tasliyamactan",
		"Güroymak’a 4×4":  "guroymaka 4x4",
		"İLICAK":          "ilicak",
		"Tatvan–Dereboyu": "tatvan-dereboyu",
	}
	for in, want := range cases {
		if got := Simplify(in); got != want {
			t.Errorf("Simplify(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestEditDistanceAndThresholds(t *testing.T) {
	if EditDistance("kartalkya", "kartalkaya") != 1 || EditDistance("tavan", "tatvan") != 1 {
		t.Error("edit distance")
	}
	if ErrorThreshold(4) != 0 || ErrorThreshold(5) != 1 || ErrorThreshold(10) != 2 {
		t.Error("thresholds")
	}
}

func TestFindHourFormats(t *testing.T) {
	hour := func(text string) *int { return FindHour(Simplify(text)).Hour }
	for text, want := range map[string]int{
		"saat 10:00": 10, "10'da": 10, "akşam 8": 20, "gece yarısı": 0, "öğlen": 12, "saat 24": 0,
	} {
		if got := hour(text); got == nil || *got != want {
			t.Errorf("FindHour(%q) = %v, want %d", text, got, want)
		}
	}
	for _, text := range []string{"Y12 açık mı", "4x4 ile"} {
		if got := hour(text); got != nil {
			t.Errorf("FindHour(%q) = %d, want none", text, *got) // road numbers are not hours
		}
	}
	if r := FindHour("saat 25"); r.Error == "" || r.Hour != nil {
		t.Errorf("invalid hour not reported: %+v", r)
	}
}

func TestSoftenedStemMatch(t *testing.T) {
	found := FindSettlements(Simplify("Ovacığa yol"), loadSettlements(t))
	if len(found) == 0 || found[0].ID != "K14" || !found[0].Dative {
		t.Fatalf("Ovacığa → %+v", found)
	}
}

func TestSuffixAndNumberAssertions(t *testing.T) {
	cases := []struct{ got, want string }{
		{WithSuffix("Taşlıyamaç", Ablative), "Taşlıyamaç'tan"},
		{WithSuffix("Mutki", Ablative), "Mutki'den"},
		{WithSuffix("Hizan", Dative), "Hizan'a"},
		{WithSuffix("Kartalkaya", Dative), "Kartalkaya'ya"},
		{WithSuffix("Çatakbaşı", Ablative), "Çatakbaşı'ndan"},
		{HourWithSuffix(10), "10:00'da"}, {HourWithSuffix(7), "07:00'de"},
		{HourWithSuffix(3), "03:00'te"}, {HourWithSuffix(0), "00:00'da"},
		{FormatNumber(16.5), "16,5"}, {FormatNumber(17), "17"}, {FormatNumber(-12), "-12"},
	}
	for _, c := range cases {
		if c.got != c.want {
			t.Errorf("got %q, want %q", c.got, c.want)
		}
	}
}

func TestParseSettlementsBothShapes(t *testing.T) {
	array, err := ParseSettlements([]byte(`[{"id":"K06","ad":"Taşlıyamaç","tur":"koy","hastane":false}]`))
	if err != nil || len(array) != 1 || array[0].ID != "K06" {
		t.Fatalf("array shape: %v %v", array, err)
	}
	seed, err := ParseSettlements([]byte(`{"merkezler":[{"id":"M","ad":"Bitlis Merkez"}],"koyler":[{"id":"K01","ad":"Karapınar"}]}`))
	if err != nil || len(seed) != 2 || !seed[0].Hospital || seed[1].Hospital || seed[1].Kind != "koy" {
		t.Fatalf("seed shape: %v %v", seed, err)
	}
	if got := FindSettlements("merkezden", seed); !reflect.DeepEqual(len(got), 1) || got[0].ID != "M" || !got[0].Ablative {
		t.Fatalf("merkez alone: %+v", got)
	}
}

func FuzzParsers(f *testing.F) {
	settlements := loadSettlements(f)
	for _, seed := range []string{"", "Taşlıyamaç'tan saat 10'da", "Y12 açık mı", "\x00\xff\xfe", "İİİ ıı", "saat 99:99", "merkez merkezden köyünden"} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, text string) {
		simple := Simplify(text)
		FindSettlements(simple, settlements)
		FindHour(simple)
		Words(simple)
		for _, kind := range []string{Ablative, Locative, Dative, ""} {
			WithSuffix(text, kind)
		}
		EditDistance(simple, text)
	})
}
