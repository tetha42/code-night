package store

import (
	"reflect"
	"testing"
)

func TestSortTurkishMatchesIntlCollator(t *testing.T) {
	// Expected orders were produced with JS: new Intl.Collator('tr',{sensitivity:'base'}).
	input := []string{"Çatak", "Cizre", "Iğdır", "İzmir", "Ilıca", "Işık", "ışık", "Şeker", "Sera",
		"Ödül", "Zeki", "Ünye", "Ulus", "Ağrı", "Gar", "Ğ", "Hasan", "Kâzım", "Kazım", "a b", "ab", "a1", "a-b"}
	want := []string{"a b", "a-b", "a1", "ab", "Ağrı", "Cizre", "Çatak", "Gar", "Ğ", "Hasan", "Iğdır",
		"Ilıca", "Işık", "ışık", "İzmir", "Kâzım", "Kazım", "Ödül", "Sera", "Şeker", "Ulus", "Ünye", "Zeki"}
	SortTurkish(input)
	if !reflect.DeepEqual(input, want) {
		t.Fatalf("order mismatch\n got %q\nwant %q", input, want)
	}
}

func TestSortTurkishSeedNames(t *testing.T) {
	names := []string{"Bitlis Merkez", "Tatvan", "Ahlat", "Adilcevaz", "Güroymak", "Hizan", "Mutki", "Çatakbaşı",
		"Cevizlik", "Ilıcak", "Karapınar", "Kartalkaya", "Kayalıdere", "Kuşkonağı", "Gölkenarı", "Süphanaltı",
		"Selçukbağ", "Sarıçiçek", "Taşlıyamaç", "Yaylakonak", "Ovacık", "Dereboyu", "Bozdağ"}
	want := []string{"Adilcevaz", "Ahlat", "Bitlis Merkez", "Bozdağ", "Cevizlik", "Çatakbaşı", "Dereboyu",
		"Gölkenarı", "Güroymak", "Hizan", "Ilıcak", "Karapınar", "Kartalkaya", "Kayalıdere", "Kuşkonağı", "Mutki",
		"Ovacık", "Sarıçiçek", "Selçukbağ", "Süphanaltı", "Taşlıyamaç", "Tatvan", "Yaylakonak"}
	SortTurkish(names)
	if !reflect.DeepEqual(names, want) {
		t.Fatalf("got %q", names)
	}
}

func TestCompareTurkishBasics(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"a", "a", 0}, {"A", "a", 0}, {"I", "ı", 0}, {"İ", "i", 0}, {"ı", "i", -1},
		{"c", "ç", -1}, {"ç", "d", -1}, {"s", "ş", -1}, {"ş", "t", -1}, {"u", "ü", -1}, {"o", "ö", -1},
		{"g", "ğ", -1}, {"ğ", "h", -1}, {"ab", "abc", -1}, {"", "a", -1}, {"a", "", 1},
	}
	for _, c := range cases {
		if got := CompareTurkish(c.a, c.b); got != c.want {
			t.Errorf("CompareTurkish(%q,%q) = %d, want %d", c.a, c.b, got, c.want)
		}
	}
}

func TestDistrictKeyAndMatchName(t *testing.T) {
	for _, in := range []string{"Güroymak", "guroymak", "GÜROYMAK", "Guroymak", "  gUROYMAK "} {
		if got := DistrictKey(in); got != "guroymak" {
			t.Errorf("DistrictKey(%q) = %q", in, got)
		}
	}
	known := []string{"Hizan", "Güroymak"}
	if name, ok := MatchName("HIZAN", known); !ok || name != "Hizan" {
		t.Errorf("MatchName HIZAN = %q,%v", name, ok)
	}
	if name, ok := MatchName("guroymak", known); !ok || name != "Güroymak" {
		t.Errorf("MatchName guroymak = %q,%v", name, ok)
	}
	for _, in := range []string{"", "   ", "Yok"} {
		if _, ok := MatchName(in, known); ok {
			t.Errorf("MatchName(%q) should not match", in)
		}
	}
}

func TestEscapeLike(t *testing.T) {
	if got := escapeLike(`50%_a\b`); got != `50\%\_a\\b` {
		t.Fatalf("got %q", got)
	}
}

func TestLoadMigrationsOrderedAndNamed(t *testing.T) {
	list, err := loadMigrations()
	if err != nil || len(list) == 0 {
		t.Fatalf("loadMigrations: %v (%d)", err, len(list))
	}
	for i, m := range list {
		if m.Version != i+1 || m.Name == "" || m.SQL == "" {
			t.Errorf("migration %d malformed: %+v", i, m.Version)
		}
	}
}
