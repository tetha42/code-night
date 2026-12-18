package closure

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

var seedClosureIDs = []string{"Y08", "Y11", "Y14", "Y19", "Y20", "Y22", "Y27"}

func decode(t testing.TB, s string) any {
	t.Helper()
	var v any
	if err := json.Unmarshal([]byte(s), &v); err != nil {
		t.Fatal(err)
	}
	return v
}

func TestSeedClosureFileParses(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "..", "data", "seed", "S1_kapatma_listesi.json"))
	if err != nil {
		t.Skip("seed file not found")
	}
	l, err := ParseJSON(raw)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(l.IDs, seedClosureIDs) {
		t.Fatalf("ids = %v", l.IDs)
	}
	if l.Source == nil || !strings.Contains(*l.Source, "AKOM") {
		t.Fatalf("source = %v", l.Source)
	}
	if l.PublishedAt == nil || *l.PublishedAt != "2027-01-15T21:30" || l.Note == nil || *l.Note == "" {
		t.Fatalf("metadata = %+v", l)
	}
}

func TestShapesAndNormalisation(t *testing.T) {
	cases := []struct {
		in   string
		want []string
	}{
		{`["Y01"," y02 ","Y01"]`, []string{"Y01", "Y02"}},
		{`[{"id":"Y03"},{"yol_id":"Y04"},{"id":null,"yol_id":"y05"}]`, []string{"Y03", "Y04", "Y05"}},
		{`{"yollar":["Y05"]}`, []string{"Y05"}},
		{`{"kapatilan_yollar":null,"yollar":["y06"]}`, []string{"Y06"}},
	}
	for _, tc := range cases {
		l, err := Parse(decode(t, tc.in))
		if err != nil || !reflect.DeepEqual(l.IDs, tc.want) {
			t.Fatalf("%s → %v, %v", tc.in, l.IDs, err)
		}
	}
}

func TestBrokenListsAreInvalidErrors(t *testing.T) {
	for _, bad := range []string{`[]`, `{"kapatilan_yollar":[]}`, `{}`, `"Y01"`, `null`, `[42]`, `[{"ad":"x"}]`, `[""]`, `[["Y01"]]`, `{"kapatilan_yollar":"Y01"}`} {
		_, err := Parse(decode(t, bad))
		var inv *InvalidError
		if !errors.As(err, &inv) || inv.Message == "" {
			t.Fatalf("%s: want InvalidError, got %v", bad, err)
		}
	}
}

func TestErrorMessagesMatchLegacy(t *testing.T) {
	_, err := Parse(decode(t, `["Y01", 42, {"ad":"x"}]`))
	want := `Kapatma listesi bozuk: 1. öğe geçerli bir yol id'si değil: 42; 2. öğe geçerli bir yol id'si değil: {"ad":"x"}`
	if err == nil || err.Error() != want {
		t.Fatalf("got %v", err)
	}
	if _, err = Parse(decode(t, `[]`)); err.Error() != "Kapatma listesi boş; en az bir yol id'si gerekli." {
		t.Fatal(err)
	}
	if _, err = Parse(decode(t, `{}`)); err.Error() != `"kapatilan_yollar" alanı yol id'lerinden oluşan bir dizi olmalı.` {
		t.Fatal(err)
	}
	if _, err = ParseJSON([]byte("{bozuk")); err.Error() != "İstek gövdesi geçerli bir JSON değil." {
		t.Fatal(err)
	}
	if _, err = ParseJSON([]byte("  ")); err.Error() != "İstek gövdesi boş; JSON bekleniyor." {
		t.Fatal(err)
	}
}

func TestDefaultsAndTruncation(t *testing.T) {
	l, _ := Parse(decode(t, `{"kapatilan_yollar":["Y01"],"kaynak":" AKOM 1 ","yayin_zamani":"2027-01-15T21:30","not":"dikkat"}`))
	if got := l.DefaultReason(); got != "AKOM 1 (yayın: 2027-01-15T21:30) — dikkat" {
		t.Fatal(got)
	}
	if l.ResolveWho(nil) != "AKOM 1" {
		t.Fatal(l.ResolveWho(nil))
	}
	bare, _ := Parse(decode(t, `["Y01"]`))
	if bare.ResolveWho(nil) != "AKOM" || bare.DefaultReason() != "Kapatma listesi" {
		t.Fatalf("%q %q", bare.ResolveWho(nil), bare.DefaultReason())
	}
	long := strings.Repeat("a", 600)
	if got := Truncate(long, 500); len([]rune(got)) != 500 || !strings.HasSuffix(got, "…") {
		t.Fatalf("len %d", len([]rune(got)))
	}
	if Truncate("kısa", 10) != "kısa" {
		t.Fatal("short text must not change")
	}
}

func TestExtraFieldsValidation(t *testing.T) {
	who, reason, err := ExtraFields(decode(t, `{"kim":" Vali ","gerekce":"kar"}`))
	if err != nil || *who != "Vali" || *reason != "kar" {
		t.Fatal(who, reason, err)
	}
	for _, bad := range []string{`{"kim":"  "}`, `{"gerekce":5}`, `{"kim":null}`, `{"gerekce":"` + strings.Repeat("x", 501) + `"}`} {
		if _, _, err := ExtraFields(decode(t, bad)); err == nil {
			t.Fatalf("%s must fail", bad)
		}
	}
	if w, r, err := ExtraFields(decode(t, `["Y01"]`)); w != nil || r != nil || err != nil {
		t.Fatal("array body has no extras")
	}
	_, _, err = ExtraFields(decode(t, `{"kim":""}`))
	if err.Error() != `"kim" alanı zorunludur ve boş olamaz.` {
		t.Fatal(err)
	}
}

func FuzzParseNeverPanics(f *testing.F) {
	f.Add([]byte(`{"kapatilan_yollar":["Y01",{"id":3}],"kim":5}`))
	f.Add([]byte(`[[],{},null,"",1e999]`))
	f.Fuzz(func(t *testing.T, raw []byte) {
		l, err := ParseJSON(raw)
		if err == nil && len(l.IDs) == 0 {
			t.Fatal("success with no ids")
		}
		var v any
		if json.Unmarshal(raw, &v) == nil {
			_, _, _ = ExtraFields(v)
		}
	})
}
