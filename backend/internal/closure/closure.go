// Package closure parses and validates valilik road-closure lists (scenario S1
// "Fırtına uyarısı"). It is a pure port of the parsing half of legacy
// backend/kapatma.js (kapatmaListesiCoz and its helpers); it knows nothing about
// the database or HTTP, and never panics on any input.
//
// Accepted shapes:
//
//	{ "kaynak": "...", "kapatilan_yollar": ["Y08", ...], "yayin_zamani": "...", "not": "..." }
//	["Y08", "Y11", ...]
//	[{ "id": "Y08" }, { "yol_id": "Y11" }]
package closure

import (
	"bytes"
	"encoding/json"
	"strings"
	"unicode/utf16"
)

// Field limits of the history table (legacy KIM_SINIRI / GEREKCE_SINIRI).
const (
	WhoLimit    = 100
	ReasonLimit = 500
)

// DefaultWho is the history actor used when neither the request nor the list names one.
const DefaultWho = "AKOM"

// InvalidError is a client error (HTTP 400 in the API). Message is the Turkish
// text the API returns; Details carries optional structured details.
type InvalidError struct {
	Message string
	Details any
}

func (e *InvalidError) Error() string { return e.Message }

func invalid(message string, details any) *InvalidError {
	return &InvalidError{Message: message, Details: details}
}

// List is a parsed closure list. Optional metadata is nil when absent/blank.
type List struct {
	IDs         []string `json:"idler"`
	Source      *string  `json:"kaynak"`
	Note        *string  `json:"not"`
	PublishedAt *string  `json:"yayin_zamani"`
}

// ParseJSON decodes raw JSON bytes (UTF-8 BOM tolerated) and parses the list.
// Syntax errors are returned as *InvalidError with the legacy API message.
func ParseJSON(raw []byte) (List, error) {
	raw = bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF})
	if len(bytes.TrimSpace(raw)) == 0 {
		return List{}, invalid("İstek gövdesi boş; JSON bekleniyor.", nil)
	}
	var data any
	if err := json.Unmarshal(raw, &data); err != nil {
		return List{}, invalid("İstek gövdesi geçerli bir JSON değil.", nil)
	}
	return Parse(data)
}

// Parse validates decoded JSON (the result of json.Unmarshal into any) and
// returns the normalised list: ids trimmed, upper-cased and de-duplicated in
// first-seen order. Any problem is reported as *InvalidError.
func Parse(data any) (List, error) {
	var raw []any
	var info map[string]any
	var isList bool
	switch v := data.(type) {
	case []any:
		raw, isList = v, true
	case map[string]any:
		info = v
		raw, isList = firstList(v)
	}
	if !isList {
		return List{}, invalid(`"kapatilan_yollar" alanı yol id'lerinden oluşan bir dizi olmalı.`, nil)
	}
	var problems []string
	var ids []string
	seen := map[string]bool{}
	for i, item := range raw {
		id, ok := roadID(item)
		if !ok {
			problems = append(problems, itoa(i)+". öğe geçerli bir yol id'si değil: "+compactJSON(item))
			continue
		}
		if !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	if len(problems) > 0 {
		return List{}, invalid("Kapatma listesi bozuk: "+strings.Join(problems, "; "), problems)
	}
	if len(ids) == 0 {
		return List{}, invalid("Kapatma listesi boş; en az bir yol id'si gerekli.", nil)
	}
	return List{
		IDs:         ids,
		Source:      textOrNil(info["kaynak"]),
		Note:        textOrNil(info["not"]),
		PublishedAt: textOrNil(info["yayin_zamani"]),
	}, nil
}

// firstList mimics `veri.kapatilan_yollar ?? veri.yollar` followed by an array check.
func firstList(obj map[string]any) ([]any, bool) {
	v := obj["kapatilan_yollar"]
	if v == nil {
		v = obj["yollar"]
	}
	list, ok := v.([]any)
	return list, ok
}

// roadID extracts the id of one list item: a string, or an object's id/yol_id.
func roadID(item any) (string, bool) {
	var candidate any = item
	if obj, ok := item.(map[string]any); ok {
		candidate = obj["id"]
		if candidate == nil {
			candidate = obj["yol_id"]
		}
	}
	s, ok := candidate.(string)
	if !ok || strings.TrimSpace(s) == "" {
		return "", false
	}
	return strings.ToUpper(strings.TrimSpace(s)), true
}

// textOrNil returns the trimmed string, or nil when not a non-blank string.
func textOrNil(v any) *string {
	s, ok := v.(string)
	if !ok || strings.TrimSpace(s) == "" {
		return nil
	}
	t := strings.TrimSpace(s)
	return &t
}

// Truncate shortens text to at most limit UTF-16 units, ending in "…" when cut
// (legacy kisalt).
func Truncate(text string, limit int) string {
	units := utf16.Encode([]rune(text))
	if len(units) <= limit {
		return text
	}
	return string(utf16.Decode(units[:limit-1])) + "…"
}

// ResolveWho is the history actor: the explicit value, else the list source
// (truncated to WhoLimit), else DefaultWho.
func (l List) ResolveWho(explicit *string) string {
	switch {
	case explicit != nil:
		return *explicit
	case l.Source != nil:
		return Truncate(*l.Source, WhoLimit)
	}
	return DefaultWho
}

// DefaultReason is the history reason: source + publication time + note.
func (l List) DefaultReason() string {
	source := "Kapatma listesi"
	if l.Source != nil {
		source = *l.Source
	}
	parts := []string{source}
	if l.PublishedAt != nil {
		parts = append(parts, "(yayın: "+*l.PublishedAt+")")
	}
	if l.Note != nil {
		parts = append(parts, "— "+*l.Note)
	}
	return Truncate(strings.Join(parts, " "), ReasonLimit)
}

// ResolveReason is the explicit reason, else DefaultReason.
func (l List) ResolveReason(explicit *string) string {
	if explicit != nil {
		return *explicit
	}
	return l.DefaultReason()
}

// RequiredText mirrors the legacy zorunluMetin check for an optional "kim" /
// "gerekce" request field: present means it must be a non-blank string of at
// most limit UTF-16 units. Returns (nil, nil) when the key is absent.
func RequiredText(body map[string]any, name string, limit int) (*string, error) {
	value, present := body[name]
	if !present {
		return nil, nil
	}
	s, ok := value.(string)
	if !ok || strings.TrimSpace(s) == "" {
		return nil, invalid(`"`+name+`" alanı zorunludur ve boş olamaz.`, nil)
	}
	t := strings.TrimSpace(s)
	if len(utf16.Encode([]rune(t))) > limit {
		return nil, invalid(`"`+name+`" alanı en fazla `+itoa(limit)+` karakter olabilir.`, nil)
	}
	return &t, nil
}

// ExtraFields reads the optional "kim" and "gerekce" overrides of a request body.
// A bare-array body has none.
func ExtraFields(data any) (who, reason *string, err error) {
	body, ok := data.(map[string]any)
	if !ok {
		return nil, nil, nil
	}
	if who, err = RequiredText(body, "kim", WhoLimit); err != nil {
		return nil, nil, err
	}
	if reason, err = RequiredText(body, "gerekce", ReasonLimit); err != nil {
		return nil, nil, err
	}
	return who, reason, nil
}

func compactJSON(v any) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
	return strings.TrimSuffix(buf.String(), "\n")
}

func itoa(n int) string {
	b, _ := json.Marshal(n)
	return string(b)
}
