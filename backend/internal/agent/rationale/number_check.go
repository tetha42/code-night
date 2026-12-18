package rationale

import (
	"encoding/json"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/tetha42/code-night/backend/internal/agent/language"
)

// Number is one number found in a text: as written and its value.
type Number struct {
	Text  string
	Value float64
}

// ParsedText holds the numbers and the Y##/K## ids found by ParseText.
type ParsedText struct {
	Numbers []Number
	IDs     []string
}

var (
	vehicleNamePattern = language.MustJSRegexp(`\b4\s*[xX×]\s*4\b`)
	idPattern          = language.MustJSRegexp(`\b([YyKk])(\d{2})\b`)
	multiplierPattern  = language.MustJSRegexp(`[x×]\s*(\d)`)
	numberPattern      = regexp.MustCompile(`\d+(?:[.,]\d+)?`)
)

func isWordByte(b byte) bool {
	return b == '_' || b >= '0' && b <= '9' || b >= 'a' && b <= 'z' || b >= 'A' && b <= 'Z'
}

func isDigitByte(b byte) bool { return b >= '0' && b <= '9' }

// stripThousandDots removes thousands dots ("1.800" → "1800") exactly like the
// JS regex /\b\d{1,3}(?:\.\d{3})+(?![\d,])/g, including its backtracking.
func stripThousandDots(s string) string {
	var out strings.Builder
	i := 0
	for i < len(s) {
		end := thousandsEnd(s, i)
		if end < 0 {
			out.WriteByte(s[i])
			i++
			continue
		}
		out.WriteString(strings.ReplaceAll(s[i:end], ".", ""))
		i = end
	}
	return out.String()
}

// thousandsEnd returns the end of a thousands-dotted number starting at i, or -1.
func thousandsEnd(s string, i int) int {
	if !isDigitByte(s[i]) || (i > 0 && isWordByte(s[i-1])) {
		return -1
	}
	j := i
	for j < len(s) && isDigitByte(s[j]) {
		j++
	}
	if j-i > 3 {
		return -1
	}
	var ends []int // end offsets after 1..k groups
	for j+4 <= len(s) && s[j] == '.' && isDigitByte(s[j+1]) && isDigitByte(s[j+2]) && isDigitByte(s[j+3]) {
		j += 4
		ends = append(ends, j)
	}
	for k := len(ends) - 1; k >= 0; k-- {
		if ends[k] == len(s) || !(isDigitByte(s[ends[k]]) || s[ends[k]] == ',') {
			return ends[k]
		}
	}
	return -1
}

// ParseText extracts numbers and ids: "×1,5" → 1.5 · "16,5 km" → 16.5 · "10:00" → 10, 0 ·
// "1.800 m" → 1800; "4x4" and "Y12" are not numbers. Port of metinCoz.
func ParseText(text string) ParsedText {
	s := vehicleNamePattern.ReplaceAllString(text, " ")
	var ids []string
	s = idPattern.ReplaceAllStringFunc(s, func(match string) string {
		ids = append(ids, strings.ToUpper(match))
		return " "
	})
	s = multiplierPattern.ReplaceAllString(s, " $1")
	s = stripThousandDots(s)
	parsed := ParsedText{IDs: ids}
	for _, m := range numberPattern.FindAllString(s, -1) {
		value, _ := strconv.ParseFloat(strings.Replace(m, ",", ".", 1), 64)
		parsed.Numbers = append(parsed.Numbers, Number{Text: m, Value: value})
	}
	return parsed
}

// AllowedValues are the numbers and ids the engine data (and the question) contain.
type AllowedValues struct {
	Numbers map[float64]struct{}
	IDs     map[string]struct{}
}

// Rule constants always allowed: 0, ×1.5 multiplier, risky threshold 3, closed threshold 5.
var ruleNumbers = []float64{0, 1.5, 3, 5}

// EngineValues collects every number (including array lengths: "3 yol kapalı") and
// id found in decoded JSON engine data plus the optional question. Port of motorDegerleri.
func EngineValues(data any, question string) AllowedValues {
	allowed := AllowedValues{Numbers: map[float64]struct{}{}, IDs: map[string]struct{}{}}
	for _, n := range ruleNumbers {
		allowed.Numbers[n] = struct{}{}
	}
	var walk func(v any)
	walk = func(v any) {
		switch t := v.(type) {
		case float64:
			if !math.IsInf(t, 0) && !math.IsNaN(t) {
				allowed.Numbers[math.Abs(t)] = struct{}{}
			}
		case string:
			parsed := ParseText(t)
			for _, n := range parsed.Numbers {
				allowed.Numbers[n.Value] = struct{}{}
			}
			for _, id := range parsed.IDs {
				allowed.IDs[id] = struct{}{}
			}
		case []any:
			allowed.Numbers[float64(len(t))] = struct{}{}
			for _, e := range t {
				walk(e)
			}
		case map[string]any:
			for _, e := range t {
				walk(e)
			}
		}
	}
	walk(data)
	if question != "" {
		walk(question)
	}
	return allowed
}

// NumberCheck is the result of CheckNumbers.
type NumberCheck struct {
	Valid     bool     `json:"gecerli"`
	Foreign   []string `json:"yabanci"` // numbers/ids not found in the engine data
	Inspected int      `json:"denetlenen"`
}

// CheckNumbers verifies that EVERY number and Y##/K## id in the texts exists in
// the engine data (decoded JSON) or the question; anything else is invented and
// the caller must fall back to the template text. Port of sayiDenetimi.
func CheckNumbers(texts []string, engineData any, question string) NumberCheck {
	allowed := EngineValues(engineData, question)
	list := make([]float64, 0, len(allowed.Numbers))
	for n := range allowed.Numbers {
		list = append(list, n)
	}
	result := NumberCheck{Foreign: []string{}}
	for _, text := range texts {
		parsed := ParseText(text)
		for _, n := range parsed.Numbers {
			result.Inspected++
			known := slices.ContainsFunc(list, func(d float64) bool { return math.Abs(d-n.Value) < 1e-6 })
			if !known && !slices.Contains(result.Foreign, n.Text) {
				result.Foreign = append(result.Foreign, n.Text)
			}
		}
		for _, id := range parsed.IDs {
			result.Inspected++
			if _, ok := allowed.IDs[id]; !ok && !slices.Contains(result.Foreign, id) {
				result.Foreign = append(result.Foreign, id)
			}
		}
	}
	result.Valid = len(result.Foreign) == 0
	return result
}

// CheckNumbersJSON is CheckNumbers for raw engine JSON (the authoritative form:
// typed structs drop fields, raw JSON keeps every number the engine sent). For
// ulasilamayan_koyler pass {"koyler": <villages>, "risk": <risk>}.
func CheckNumbersJSON(texts []string, rawEngineJSON []byte, question string) (NumberCheck, error) {
	var data any
	if err := json.Unmarshal(rawEngineJSON, &data); err != nil {
		return NumberCheck{}, err
	}
	return CheckNumbers(texts, data, question), nil
}
