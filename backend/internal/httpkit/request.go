package httpkit

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf16"
)

// MaxBodyBytes is the request body limit (legacy GOVDE_SINIRI): 1 MB.
const MaxBodyBytes = 1024 * 1024

// abortBodyBytes: beyond this the rest of the body is not drained (connection is dropped).
const abortBodyBytes = 16 * MaxBodyBytes

const bodyTooLargeMessage = "İstek gövdesi çok büyük (en fazla 1 MB)."

// JSONObject is a decoded JSON object (body of most POST/PATCH requests).
type JSONObject map[string]any

// TrimJS trims like JavaScript's String.prototype.trim (Unicode spaces + BOM, but not U+0085).
func TrimJS(s string) string {
	return strings.TrimFunc(s, func(r rune) bool {
		return r == '\uFEFF' || (r != '\u0085' && unicode.IsSpace(r))
	})
}

// JSLength is the length of s in UTF-16 code units (JavaScript's String#length).
func JSLength(s string) int {
	n := 0
	for _, r := range s {
		n += utf16.RuneLen(r)
		if utf16.RuneLen(r) < 0 {
			n++
		}
	}
	return n
}

// ReadBody reads the whole request body as text. Over MaxBodyBytes → 413 (the rest
// of the body is drained first so the client can still read the answer; beyond 16 MB
// the connection is simply cut). Legacy govdeOku.
func ReadBody(r *http.Request) (string, error) {
	if r.Body == nil {
		return "", nil
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, MaxBodyBytes+1))
	if err != nil {
		return "", fmt.Errorf("read body: %w", err)
	}
	if len(data) > MaxBodyBytes {
		_, _ = io.Copy(io.Discard, io.LimitReader(r.Body, abortBodyBytes-MaxBodyBytes))
		return "", NewError(http.StatusRequestEntityTooLarge, bodyTooLargeMessage)
	}
	return string(data), nil
}

// ParseJSONAny decodes any JSON value (BOM tolerated). Empty → 400, invalid → 400.
func ParseJSONAny(text string) (any, error) {
	if TrimJS(text) == "" {
		return nil, BadRequest("İstek gövdesi boş; JSON bekleniyor.")
	}
	var v any
	if err := json.Unmarshal([]byte(strings.TrimPrefix(text, "\uFEFF")), &v); err != nil {
		return nil, BadRequest("İstek gövdesi geçerli bir JSON değil.")
	}
	return v, nil
}

// ParseJSONObject decodes a JSON OBJECT (array, number, null are rejected). Legacy jsonCoz.
func ParseJSONObject(text string) (JSONObject, error) {
	v, err := ParseJSONAny(text)
	if err != nil {
		return nil, err
	}
	obj, ok := v.(map[string]any)
	if !ok {
		return nil, BadRequest("İstek gövdesi bir JSON nesnesi olmalı.")
	}
	return obj, nil
}

// ReadJSONObject is ReadBody + ParseJSONObject.
func ReadJSONObject(r *http.Request) (JSONObject, error) {
	text, err := ReadBody(r)
	if err != nil {
		return nil, err
	}
	return ParseJSONObject(text)
}

// QueryValue returns the trimmed query value; "" means "no filter" (legacy sorguDegeri).
func QueryValue(q url.Values, name string) string {
	return TrimJS(q.Get(name))
}

// MustBeOneOf fails with 400 when value is set (non-empty) but not in allowed (legacy listedeOlmali).
func MustBeOneOf(value string, allowed []string, field string) (string, error) {
	if value == "" {
		return value, nil
	}
	for _, a := range allowed {
		if a == value {
			return value, nil
		}
	}
	return "", BadRequest(fmt.Sprintf("Geçersiz %s değeri: \"%s\". Geçerli değerler: %s.",
		field, value, strings.Join(allowed, ", ")))
}

// RequiredText reads a required, non-blank string field no longer than max characters
// (UTF-16 units, like legacy). Returns the trimmed value (legacy zorunluMetin).
func RequiredText(body JSONObject, field string, max int) (string, error) {
	s, ok := body[field].(string)
	if !ok || TrimJS(s) == "" {
		return "", BadRequest(fmt.Sprintf("\"%s\" alanı zorunludur ve boş olamaz.", field))
	}
	s = TrimJS(s)
	if JSLength(s) > max {
		return "", BadRequest(fmt.Sprintf("\"%s\" alanı en fazla %d karakter olabilir.", field, max))
	}
	return s, nil
}

// MustBeObject checks that v is a JSON object (legacy nesneOlmali).
func MustBeObject(v any, field string) (JSONObject, error) {
	obj, ok := v.(map[string]any)
	if !ok {
		return nil, BadRequest(fmt.Sprintf("\"%s\" alanı bir JSON nesnesi olmalı.", field))
	}
	return obj, nil
}

var integerPattern = regexp.MustCompile(`^-?\d+$`)

// IntQuery reads an integer query parameter in [min,max]. ok=false when not given
// (legacy tamSayiSorgu with default undefined; callers apply their own default).
func IntQuery(q url.Values, name string, min, max int) (value int, ok bool, err error) {
	raw := QueryValue(q, name)
	if raw == "" {
		return 0, false, nil
	}
	if !integerPattern.MatchString(raw) {
		return 0, false, BadRequest(fmt.Sprintf("\"%s\" bir tam sayı olmalı (gelen: \"%s\").", name, raw))
	}
	n, perr := strconv.ParseFloat(raw, 64) // like JS Number(): huge values stay in range checks
	if perr != nil || n < float64(min) || n > float64(max) {
		return 0, false, BadRequest(fmt.Sprintf("\"%s\" %d ile %d arasında olmalı (gelen: %s).",
			name, min, max, FormatNumber(n)))
	}
	return int(n), true, nil
}

// ListQuery reads a comma separated list (?kapat=Y14,Y15): trimmed, blanks and
// duplicates dropped, first-seen order kept (legacy listeSorgu). Never nil.
func ListQuery(q url.Values, name string) []string {
	out := []string{}
	raw := QueryValue(q, name)
	if raw == "" {
		return out
	}
	seen := map[string]bool{}
	for _, part := range strings.Split(raw, ",") {
		part = TrimJS(part)
		if part != "" && !seen[part] {
			seen[part] = true
			out = append(out, part)
		}
	}
	return out
}

// CSVSeparatorQuery resolves ?ayrac= (virgul | noktali_virgul) to the separator; default ",".
func CSVSeparatorQuery(q url.Values) (string, error) {
	name, err := MustBeOneOf(QueryValue(q, "ayrac"), CSVSeparatorNames, "ayrac")
	if err != nil {
		return "", err
	}
	if name == "" {
		name = "virgul"
	}
	return CSVSeparators[name], nil
}
