package seedaudit

import (
	"bytes"
	"encoding/json"
	"math"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"
)

// This file reproduces the JavaScript value formatting the legacy report text
// relied on (JSON.stringify, Number→string, ===), so that report lines stay
// byte-identical to the Node implementation.

// record is a decoded JSON object.
type record = map[string]any

func isObject(x any) bool {
	_, ok := x.(map[string]any)
	return ok
}

func isFiniteNumber(x any) bool {
	f, ok := x.(float64)
	return ok && !math.IsInf(f, 0) && !math.IsNaN(f)
}

// isBlank mirrors legacy bosMu: missing, null or whitespace-only string.
func isBlank(x any) bool {
	if x == nil {
		return true
	}
	s, ok := x.(string)
	return ok && strings.TrimSpace(s) == ""
}

// jsNumber formats a float64 like JavaScript's Number.prototype.toString.
func jsNumber(f float64) string {
	switch {
	case math.IsNaN(f):
		return "NaN"
	case math.IsInf(f, 1):
		return "Infinity"
	case math.IsInf(f, -1):
		return "-Infinity"
	case f == 0:
		return "0"
	}
	abs := math.Abs(f)
	if abs >= 1e21 || abs < 1e-6 {
		s := strconv.FormatFloat(f, 'e', -1, 64)
		mant, exp, _ := strings.Cut(s, "e")
		sign := exp[:1]
		digits := strings.TrimLeft(exp[1:], "0")
		return mant + "e" + sign + digits
	}
	return strconv.FormatFloat(f, 'f', -1, 64)
}

// show mirrors legacy goster: JSON.stringify, "yok" for a missing value.
// A missing value is represented by the absent sentinel.
func show(x any) string {
	if _, ok := x.(absent); ok {
		return "yok"
	}
	return jsonString(x)
}

// absent marks "property not present" (JS undefined).
type absent struct{}

// field reads a property; a missing key yields the absent sentinel.
func field(r record, key string) any {
	if v, ok := r[key]; ok {
		return v
	}
	return absent{}
}

// present normalises the absent sentinel to nil for value checks.
func present(x any) any {
	if _, ok := x.(absent); ok {
		return nil
	}
	return x
}

func jsonString(x any) string {
	switch v := x.(type) {
	case nil:
		return "null"
	case absent:
		return "undefined"
	case bool:
		if v {
			return "true"
		}
		return "false"
	case float64:
		if math.IsInf(v, 0) || math.IsNaN(v) {
			return "null"
		}
		return jsNumber(v)
	case string:
		var buf bytes.Buffer
		enc := json.NewEncoder(&buf)
		enc.SetEscapeHTML(false)
		_ = enc.Encode(v)
		out := strings.TrimSuffix(buf.String(), "\n")
		out = strings.ReplaceAll(out, `\u2028`, "\u2028")
		return strings.ReplaceAll(out, `\u2029`, "\u2029")
	case []any:
		parts := make([]string, len(v))
		for i, e := range v {
			if _, isAbsent := e.(absent); isAbsent {
				parts[i] = "null"
			} else {
				parts[i] = jsonString(e)
			}
		}
		return "[" + strings.Join(parts, ",") + "]"
	case map[string]any:
		keys := make([]string, 0, len(v))
		for k := range v {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		parts := make([]string, len(keys))
		for i, k := range keys {
			parts[i] = jsonString(k) + ":" + jsonString(v[k])
		}
		return "{" + strings.Join(parts, ",") + "}"
	}
	return "null"
}

// plain mirrors a JS template-literal interpolation of a scalar.
func plain(x any) string {
	switch v := x.(type) {
	case string:
		return v
	case float64:
		return jsNumber(v)
	case bool:
		if v {
			return "true"
		}
		return "false"
	case nil:
		return "null"
	case absent:
		return "undefined"
	}
	return jsonString(x)
}

// looseKey maps scalars to a comparable key so JS `===` / Set membership can be
// reproduced; objects and arrays never match anything (reference equality).
func looseKey(x any) (string, bool) {
	switch v := x.(type) {
	case string:
		return "s:" + v, true
	case float64:
		return "n:" + jsNumber(v), true
	case bool:
		return "b:" + plain(v), true
	case nil:
		return "z:", true
	}
	return "", false
}

func strictEqual(a, b any) bool {
	ka, okA := looseKey(present(a))
	kb, okB := looseKey(present(b))
	return okA && okB && ka == kb
}

// padEnd mirrors String.prototype.padEnd (UTF-16 code units).
func padEnd(s string, width int) string {
	n := len(utf16.Encode([]rune(s)))
	if n >= width {
		return s
	}
	return s + strings.Repeat(" ", width-n)
}
