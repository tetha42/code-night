package store

import (
	"sort"
	"strings"
	"unicode"
)

// turkishAlphabet is the collation order of letters for Turkish names
// (ICU "tr" tailoring: ç after c, ğ after g, ı before i, ö after o, ş after s, ü after u).
const turkishAlphabet = "abcçdefgğhıijklmnoöpqrsştuüvwxyz"

// letterRank maps each Turkish-alphabet letter to its position.
var letterRank = func() map[rune]int {
	m := make(map[rune]int, len(turkishAlphabet))
	for i, r := range []rune(turkishAlphabet) {
		m[r] = i
	}
	return m
}()

// accentFold maps accented Latin letters that Turkish does not treat as separate
// letters to their base letter (Intl.Collator sensitivity "base" ignores them).
var accentFold = map[rune]rune{
	'â': 'a', 'á': 'a', 'à': 'a', 'ä': 'a', 'î': 'i', 'í': 'i', 'ì': 'i', 'ï': 'i',
	'û': 'u', 'ú': 'u', 'ù': 'u', 'é': 'e', 'è': 'e', 'ê': 'e', 'ë': 'e',
	'ó': 'o', 'ò': 'o', 'ô': 'o', 'ñ': 'n', 'ý': 'y', 'ÿ': 'y',
}

// foldTurkishRune lower-cases one rune with Turkish rules (I→ı, İ→i) and drops
// accents that are not part of the Turkish alphabet.
func foldTurkishRune(r rune) rune {
	switch r {
	case 'I':
		return 'ı'
	case 'İ':
		return 'i'
	}
	r = unicode.ToLower(r)
	if base, ok := accentFold[r]; ok {
		return base
	}
	return r
}

// collationKey orders runes: punctuation/space < digits < Turkish letters < other.
func collationKey(r rune) (tier, value int) {
	r = foldTurkishRune(r)
	if rank, ok := letterRank[r]; ok {
		return 2, rank
	}
	switch {
	case unicode.IsDigit(r):
		return 1, int(r)
	case unicode.IsLetter(r):
		return 3, int(r)
	}
	return 0, int(r)
}

// CompareTurkish compares a and b in Turkish alphabetical order, ignoring case and
// non-Turkish accents (parity with JS Intl.Collator('tr', {sensitivity: 'base'})).
// It returns -1, 0 or +1.
func CompareTurkish(a, b string) int {
	ra, rb := []rune(a), []rune(b)
	for i := 0; i < len(ra) && i < len(rb); i++ {
		ta, va := collationKey(ra[i])
		tb, vb := collationKey(rb[i])
		switch {
		case ta != tb:
			return signOf(ta - tb)
		case va != vb:
			return signOf(va - vb)
		}
	}
	return signOf(len(ra) - len(rb))
}

func signOf(n int) int {
	switch {
	case n < 0:
		return -1
	case n > 0:
		return 1
	}
	return 0
}

// SortTurkish sorts names in place (stable) in Turkish alphabetical order.
func SortTurkish(names []string) {
	sort.SliceStable(names, func(i, j int) bool { return CompareTurkish(names[i], names[j]) < 0 })
}

// asciiLetters turns the Turkish-specific letters into their ASCII look-alikes.
var asciiLetters = strings.NewReplacer(
	"ç", "c", "ğ", "g", "ı", "i", "ö", "o", "ş", "s", "ü", "u",
	"â", "a", "î", "i", "û", "u",
)

// DistrictKey normalises a district / weather-region name so that "Güroymak",
// "guroymak" and "GÜROYMAK" give the same key (legacy ilceAnahtari).
func DistrictKey(name string) string {
	var b strings.Builder
	for _, r := range strings.TrimSpace(name) {
		b.WriteRune(foldTurkishRune(r))
	}
	s := asciiLetters.Replace(b.String())
	// foldTurkishRune already removed common accents; drop remaining combining marks.
	return strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Mn, r) {
			return -1
		}
		return r
	}, s)
}

// MatchName maps free-form input to one of the known names, ignoring case and
// Turkish-letter differences. It reports false when nothing matches
// (legacy ilceEsle).
func MatchName(input string, known []string) (string, bool) {
	if strings.TrimSpace(input) == "" {
		return "", false
	}
	want := DistrictKey(input)
	for _, name := range known {
		if DistrictKey(name) == want {
			return name, true
		}
	}
	return "", false
}

// sortStable is a small generic stable sort helper.
func sortStable[T any](list []T, less func(a, b T) bool) {
	sort.SliceStable(list, func(i, j int) bool { return less(list[i], list[j]) })
}
