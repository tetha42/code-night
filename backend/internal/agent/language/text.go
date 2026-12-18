// Package language holds the pure Turkish text helpers of the decision agent:
// normalization, fuzzy settlement matching, hour parsing, suffix harmony and
// number formatting. It is a byte-for-byte port of the legacy
// frontend/js/ajan/turkce.js (the JS original keeps running client side), so
// every function here must keep producing the same output as its JS twin.
package language

import (
	"math"
	"regexp"
	"strconv"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// Text normalization -------------------------------------------------------

var letterMap = strings.NewReplacer(
	"ç", "c", "ğ", "g", "ı", "i", "ö", "o", "ş", "s", "ü", "u", "â", "a", "î", "i", "û", "u",
)

var apostropheRemover = strings.NewReplacer("'", "", "’", "", "‘", "", "`", "", "´", "")

var symbolMap = strings.NewReplacer("×", "x", "–", "-", "—", "-")

// Simplify turns "TAŞLIYAMAÇ'tan" into "tasliyamactan": Turkish lower-casing,
// ASCII letters, apostrophes dropped (the suffix sticks to the name),
// "×" → "x" and dashes → "-". Port of sadelestir.
func Simplify(text string) string {
	lower := strings.ToLowerSpecial(unicode.TurkishCase, text)
	lower = letterMap.Replace(lower)
	decomposed := norm.NFD.String(lower)
	var out strings.Builder
	out.Grow(len(decomposed))
	for _, r := range decomposed {
		if r >= 0x300 && r <= 0x36f {
			continue // combining marks
		}
		out.WriteRune(r)
	}
	return symbolMap.Replace(apostropheRemover.Replace(out.String()))
}

// Word is a run of [a-z0-9] in simplified text with its byte offset.
type Word struct {
	Text   string
	Offset int
}

// Words splits simplified text into [a-z0-9]+ runs (kelimeler).
func Words(simple string) []Word {
	var words []Word
	start := -1
	for i := 0; i <= len(simple); i++ {
		inWord := i < len(simple) && isWordByte(simple[i])
		switch {
		case inWord && start < 0:
			start = i
		case !inWord && start >= 0:
			words = append(words, Word{Text: simple[start:i], Offset: start})
			start = -1
		}
	}
	return words
}

func isWordByte(b byte) bool { return (b >= 'a' && b <= 'z') || (b >= '0' && b <= '9') }

// EditDistance is the Levenshtein distance between a and b (bytes: callers
// pass simplified ASCII words). Port of duzenlemeUzakligi.
func EditDistance(a, b string) int {
	if a == b {
		return 0
	}
	previous := make([]int, len(b)+1)
	for j := range previous {
		previous[j] = j
	}
	for i := 1; i <= len(a); i++ {
		row := make([]int, len(b)+1)
		row[0] = i
		for j := 1; j <= len(b); j++ {
			cost := 1
			if a[i-1] == b[j-1] {
				cost = 0
			}
			row[j] = min(previous[j]+1, row[j-1]+1, previous[j-1]+cost)
		}
		previous = row
	}
	return previous[len(b)]
}

// ErrorThreshold is the typo budget by name length: ≤4 letters 0, 5–7 → 1, 8+ → 2.
func ErrorThreshold(length int) int {
	switch {
	case length <= 4:
		return 0
	case length <= 7:
		return 1
	}
	return 2
}

// JavaScript-compatible number formatting ----------------------------------

// JSNumberString renders n exactly like JavaScript's String(number).
func JSNumberString(n float64) string {
	switch {
	case math.IsNaN(n):
		return "NaN"
	case math.IsInf(n, 1):
		return "Infinity"
	case math.IsInf(n, -1):
		return "-Infinity"
	case n == 0:
		return "0"
	}
	sign := ""
	if n < 0 {
		sign, n = "-", -n
	}
	sci := strconv.FormatFloat(n, 'e', -1, 64) // d.ddde±xx, shortest digits
	mantissa, expText, _ := strings.Cut(sci, "e")
	exp, _ := strconv.Atoi(expText)
	digits := strings.Replace(mantissa, ".", "", 1)
	k, pointPos := len(digits), exp+1
	switch {
	case k <= pointPos && pointPos <= 21:
		return sign + digits + strings.Repeat("0", pointPos-k)
	case 0 < pointPos && pointPos <= 21:
		return sign + digits[:pointPos] + "." + digits[pointPos:]
	case -6 < pointPos && pointPos <= 0:
		return sign + "0." + strings.Repeat("0", -pointPos) + digits
	}
	expSign := "+"
	if pointPos-1 < 0 {
		expSign = "-"
	}
	absExp := pointPos - 1
	if absExp < 0 {
		absExp = -absExp
	}
	tail := strconv.Itoa(absExp)
	if k == 1 {
		return sign + digits + "e" + expSign + tail
	}
	return sign + digits[:1] + "." + digits[1:] + "e" + expSign + tail
}

// FormatNumber writes 16.5 as "16,5" (Turkish decimal comma), rounding to two
// decimals like JS Math.round. Port of sayiYaz.
func FormatNumber(n float64) string {
	if math.IsNaN(n) || math.IsInf(n, 0) {
		return JSNumberString(n)
	}
	rounded := math.Floor(n*100+0.5) / 100
	return strings.Replace(JSNumberString(rounded), ".", ",", 1)
}

// Pad2 left-pads a non-negative number with zeros to two digits (padStart(2,'0')).
func Pad2(n int) string {
	s := strconv.Itoa(n)
	if len(s) < 2 {
		return "0" + s
	}
	return s
}

// JavaScript-compatible regexp helpers --------------------------------------

// jsWhitespace is the JS \s class (Go's \s is ASCII only).
const jsWhitespace = `[\t-\r \x{a0}\x{1680}\x{2000}-\x{200a}\x{2028}\x{2029}\x{202f}\x{205f}\x{3000}\x{feff}]`

// MustJSRegexp compiles a pattern where \s means the JavaScript whitespace
// class. \s must not be used inside [...] groups.
func MustJSRegexp(pattern string) *regexp.Regexp {
	return regexp.MustCompile(strings.ReplaceAll(pattern, `\s`, jsWhitespace))
}
