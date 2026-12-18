package risk

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func FuzzParseHour(f *testing.F) {
	for _, s := range []string{"5", "05:00", "2027-01-15T05:00", "24", "", " 7 ", "05:30", "٣", "1:5", "\ufeff7"} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, s string) {
		h, ok := ParseHour(s)
		if ok && (h < 0 || h > 23) {
			t.Fatalf("ParseHour(%q) = %d out of range", s, h)
		}
		if ok {
			// A successful parse must be stable under the canonical spellings.
			for _, canonical := range []string{HourText(h), TimeText(h)} {
				if got, ok2 := ParseHour(canonical); !ok2 || got != h {
					t.Fatalf("canonical %q of %d does not parse back", canonical, h)
				}
			}
		}
	})
}

func FuzzDistrictKey(f *testing.F) {
	for _, s := range []string{"Güroymak", "GÜROYMAK", "HİZAN", "ıİ", "e\u0301", "", " x ", "Ǆ", "ß"} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, s string) {
		k := DistrictKey(s)
		if !utf8.ValidString(k) {
			t.Fatalf("invalid UTF-8 key for %q", s)
		}
		if strings.ContainsAny(k, "çğıöşüâîû") {
			t.Fatalf("key %q still has Turkish letters", k)
		}
		if match, ok := MatchDistrict(s, []string{s}); utf8.ValidString(s) && trimJS(s) != "" && (!ok || match != s) {
			t.Fatalf("district does not match itself: %q", s)
		}
	})
}
