package language

import (
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

// HourResult is the outcome of FindHour. Hour is nil when the text has no hour.
type HourResult struct {
	Hour        *int
	Assumptions []string
	Error       string // non-empty for an invalid hour such as 25:00
}

type dayPeriod struct {
	pattern *regexp.Regexp
	name    string
	convert func(int) int
}

var dayPeriods = []dayPeriod{
	{MustJSRegexp(`ogleden\s+sonra`), "öğleden sonra", func(h int) int { return plusTwelveBelow(h) }},
	{MustJSRegexp(`\baksam`), "akşam", func(h int) int { return plusTwelveBelow(h) }},
	// legacy also guards "gece (?!yarisi)", which FindHour already excluded earlier
	{MustJSRegexp(`\bgece\b`), "gece", func(h int) int {
		switch {
		case h >= 9 && h <= 11:
			return h + 12
		case h == 12:
			return 0
		}
		return h
	}},
	{MustJSRegexp(`\bsabah`), "sabah", func(h int) int {
		if h == 12 {
			return 0
		}
		return h
	}},
	{MustJSRegexp(`\bogle(n|yin)?\b`), "öğle", func(h int) int {
		if h >= 1 && h <= 5 {
			return h + 12
		}
		return h
	}},
}

func plusTwelveBelow(h int) int {
	if h < 12 {
		return h + 12
	}
	return h
}

// The JS lookahead (?![0-9]) is expressed as a consumed non-digit-or-end; the
// leftmost match and its captures are identical.
var (
	midnightPattern   = MustJSRegexp(`gece\s*yarisi`)
	clockPattern      = MustJSRegexp(`(?:^|[^0-9a-z.,])(\d{1,2})[:.](\d{2})(?:[^0-9]|$)`)
	hourWordPattern   = MustJSRegexp(`\bsaat\s*(\d{1,2})(?:[^0-9]|$)`)
	periodHourPattern = MustJSRegexp(`\b(?:sabah|aksam|gece|oglen?|ogleden\s+sonra)\s+(?:saat\s*)?(\d{1,2})(?:[^0-9]|$)`)
	suffixedPattern   = MustJSRegexp(`(?:^|[^0-9a-z])(\d{1,2})(?:de|da|te|ta|deki|daki|teki|taki|e|a|ye|ya)\b`)
	noonPattern       = MustJSRegexp(`\boglen?\b`)
	afternoonPattern  = regexp.MustCompile(`ogleden`)
)

func atoi(s string) int { n, _ := strconv.Atoi(s); return n }

// FindHour extracts the hour from simplified text: "10:00", "10'da", "sabah 7",
// "akşam 8", "gece yarısı". Port of saatBul.
func FindHour(simple string) HourResult {
	assumptions := []string{}
	zero := 0
	if midnightPattern.MatchString(simple) {
		return HourResult{Hour: &zero, Assumptions: assumptions}
	}
	hour, minute, found := 0, 0, false
	switch {
	case clockPattern.MatchString(simple):
		m := clockPattern.FindStringSubmatch(simple)
		hour, minute, found = atoi(m[1]), atoi(m[2]), true
	case hourWordPattern.MatchString(simple):
		hour, found = atoi(hourWordPattern.FindStringSubmatch(simple)[1]), true
	case periodHourPattern.MatchString(simple):
		hour, found = atoi(periodHourPattern.FindStringSubmatch(simple)[1]), true
	case suffixedPattern.MatchString(simple):
		hour, found = atoi(suffixedPattern.FindStringSubmatch(simple)[1]), true
	case noonPattern.MatchString(simple) && !afternoonPattern.MatchString(simple):
		noon := 12
		return HourResult{Hour: &noon, Assumptions: assumptions}
	}
	if !found {
		return HourResult{Assumptions: assumptions}
	}
	if minute > 59 || hour > 24 {
		return HourResult{Assumptions: assumptions, Error: "Geçersiz saat: " + strconv.Itoa(hour) + ":" + Pad2(minute)}
	}
	if hour == 24 {
		hour = 0
		assumptions = append(assumptions, "24:00 gece yarısı (00:00) olarak alındı.")
	}
	for _, p := range dayPeriods {
		if !p.pattern.MatchString(simple) {
			continue
		}
		converted := p.convert(hour)
		if converted != hour {
			assumptions = append(assumptions, `"`+p.name+" "+strconv.Itoa(hour)+`" `+Pad2(converted)+":00 olarak alındı.")
		}
		hour = converted
		break
	}
	if minute != 0 {
		assumptions = append(assumptions, "Hava verisi saatliktir: "+Pad2(hour)+":"+Pad2(minute)+
			" yerine "+Pad2(hour)+":00 verisi kullanıldı.")
	}
	return HourResult{Hour: &hour, Assumptions: assumptions}
}

// Suffix harmony ---------------------------------------------------------------

// Case selects the suffix kind for WithSuffix.
const (
	Ablative = "ayrilma" // -dan/-den/-tan/-ten
	Locative = "bulunma" // -da/-de/-ta/-te
	Dative   = "yonelme" // -a/-e/-ya/-ye
)

var possessiveEnding = regexp.MustCompile(`(başı|boyu|kenarı|altı|üstü|konağı|ağzı|yanı|önü|içi)$`)

const vowels = "aeıioöuü"

// WithSuffix attaches a case suffix to a proper name with an apostrophe:
// WithSuffix("Taşlıyamaç", Ablative) → "Taşlıyamaç'tan". Port of ekli.
func WithSuffix(name, kind string) string {
	lower := strings.ToLowerSpecial(unicode.TurkishCase, name)
	lastVowel := 'e'
	for _, r := range lower {
		if strings.ContainsRune(vowels, r) {
			lastVowel = r
		}
	}
	back := strings.ContainsRune("aıou", lastVowel)
	last, endsInVowel := rune(0), true // JS quirk: empty name tests the text "undefined"
	if lower != "" {
		runes := []rune(lower)
		last = runes[len(runes)-1]
		endsInVowel = strings.ContainsRune(vowels, last)
	}
	harmony := "e"
	if back {
		harmony = "a"
	}
	if possessiveEnding.MatchString(lower) {
		linking := "nd"
		if kind == Dative {
			linking = "n"
		}
		tail := ""
		if kind == Ablative {
			tail = "n"
		}
		return name + "'" + linking + harmony + tail
	}
	if kind == Dative {
		glide := ""
		if endsInVowel {
			glide = "y"
		}
		return name + "'" + glide + harmony
	}
	d := "d"
	if strings.ContainsRune("fstkçşhp", last) {
		d = "t"
	}
	stem := d + harmony
	if kind == Ablative {
		stem += "n"
	}
	return name + "'" + stem
}

// HourWithSuffix renders an hour with its locative suffix: 10 → "10:00'da",
// 7 → "07:00'de", 3 → "03:00'te". Port of saatEkli.
func HourWithSuffix(hour int) string {
	suffixByLastDigit := []string{"da", "de", "de", "te", "te", "te", "da", "de", "de", "da"}
	var suffix string
	switch {
	case hour == 0 || hour == 10:
		suffix = "da"
	case hour == 20:
		suffix = "de"
	default:
		suffix = suffixByLastDigit[((hour%10)+10)%10]
	}
	return Pad2(hour) + ":00'" + suffix
}

var statusNames = map[string]string{"acik": "açık", "riskli": "riskli", "kapali": "kapalı"}

// StatusName gives the readable Turkish road status (durumAdi).
func StatusName(status string) string {
	if name, ok := statusNames[status]; ok {
		return name
	}
	if status == "" {
		return "bilinmiyor"
	}
	return status
}
