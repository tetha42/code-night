package risk

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// hourPattern accepts "5", "05", "5:00", "05:00:00", "2027-01-15T05:00", "2027-01-15 05:00:00".
var hourPattern = regexp.MustCompile(`^(?:\d{4}-\d{2}-\d{2}[T ])?(\d{1,2})(?::(\d{2})(?::(\d{2}))?)?$`)

// isJSSpace matches the characters JavaScript's String.prototype.trim removes.
func isJSSpace(r rune) bool {
	switch r {
	case '\t', '\n', '\v', '\f', '\r', ' ', 0xFEFF, 0x2028, 0x2029:
		return true
	}
	return unicode.Is(unicode.Zs, r)
}

func trimJS(s string) string { return strings.TrimFunc(s, isJSSpace) }

// ParseHour normalizes a textual hour to 0..23 (legacy saatCoz). The date part is
// ignored; minutes/seconds other than 00 or an hour above 23 yield ok=false.
func ParseHour(input string) (hour int, ok bool) {
	m := hourPattern.FindStringSubmatch(trimJS(input))
	if m == nil {
		return 0, false
	}
	h, _ := strconv.Atoi(m[1])
	if h > 23 {
		return 0, false
	}
	if (m[2] != "" && m[2] != "00") || (m[3] != "" && m[3] != "00") {
		return 0, false
	}
	return h, true
}

// ParseHourNumber accepts a numeric hour: only whole numbers 0..23 are valid.
func ParseHourNumber(n float64) (hour int, ok bool) {
	if !(n >= 0 && n <= 23) || n != float64(int(n)) {
		return 0, false
	}
	return int(n), true
}

// HourText formats 7 as "07:00" (legacy saatMetni).
func HourText(hour int) string { return fmt.Sprintf("%02d:00", hour) }

// TimeText formats 7 as "2027-01-15T07:00", the time format of hava.json (legacy zamanMetni).
func TimeText(hour int) string { return ScenarioDay + "T" + HourText(hour) }

var turkishLetters = map[rune]rune{'ç': 'c', 'ğ': 'g', 'ı': 'i', 'ö': 'o', 'ş': 's', 'ü': 'u', 'â': 'a', 'î': 'i', 'û': 'u'}

// DistrictKey folds case and Turkish letters so "Güroymak", "GÜROYMAK" and
// "guroymak" share one key (legacy ilceAnahtari).
func DistrictKey(s string) string {
	lower := strings.Map(unicode.TurkishCase.ToLower, trimJS(s))
	folded := strings.Map(func(r rune) rune {
		if to, ok := turkishLetters[r]; ok {
			return to
		}
		return r
	}, lower)
	var b strings.Builder
	b.Grow(len(folded))
	for _, r := range norm.NFD.String(folded) {
		if r >= 0x0300 && r <= 0x036f {
			continue
		}
		b.WriteRune(r)
	}
	return b.String()
}

// MatchDistrict maps input to one of the known district names (legacy ilceEsle).
func MatchDistrict(input string, districts []string) (string, bool) {
	if trimJS(input) == "" {
		return "", false
	}
	want := DistrictKey(input)
	for _, d := range districts {
		if DistrictKey(d) == want {
			return d, true
		}
	}
	return "", false
}
