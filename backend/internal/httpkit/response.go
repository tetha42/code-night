// Package httpkit is the small HTTP toolkit shared by the Kış Kalkanı Go services.
// It reproduces the legacy Node.js contract byte for byte where it matters:
//   - error body {"hata":{"kod":<int>,"mesaj":"...","ayrintilar"?:...}}
//   - JSON bodies without HTML escaping (JSON.stringify style), no trailing newline
//   - CORS headers on every API answer, Cache-Control: no-store
//   - raw (non-JSON) answers such as CSV downloads
//
// Handlers return (value, error). A *Error becomes the error body; any other error
// becomes a 500 with the generic Turkish message. A *RawResponse is written as-is.
package httpkit

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
)

// InternalErrorMessage is the body message of unexpected (500) errors.
const InternalErrorMessage = "Sunucu hatası. Lütfen tekrar deneyin."

// gzipMinBytes: smaller bodies are not worth compressing.
const gzipMinBytes = 1024

// Error is an HTTP error with a status code and a Turkish message (legacy HttpHata).
// Details (legacy `ayrintilar`) is optional and only serialized when non-nil.
type Error struct {
	Status  int
	Message string
	Headers map[string]string
	Details any
}

func (e *Error) Error() string { return e.Message }

// NewError builds an error with an arbitrary status.
func NewError(status int, message string) *Error {
	return &Error{Status: status, Message: message}
}

// NotFound builds a 404 error (legacy bulunamadi).
func NotFound(message string) *Error { return NewError(http.StatusNotFound, message) }

// BadRequest builds a 400 error with optional details (legacy gecersiz).
func BadRequest(message string, details ...any) *Error {
	e := NewError(http.StatusBadRequest, message)
	if len(details) > 0 {
		e.Details = details[0]
	}
	return e
}

// AsError extracts a *Error from err (nil if err is not an HTTP error).
func AsError(err error) *Error {
	var he *Error
	if errors.As(err, &he) {
		return he
	}
	return nil
}

// CORSHeaders are added to every API answer so the frontend may run on another port.
var CORSHeaders = [][2]string{
	{"Access-Control-Allow-Origin", "*"},
	{"Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS"},
	{"Access-Control-Allow-Headers", "Content-Type, Authorization"},
	{"Access-Control-Max-Age", "86400"},
}

// SetCORS writes the CORS headers.
func SetCORS(h http.Header) {
	for _, kv := range CORSHeaders {
		h.Set(kv[0], kv[1])
	}
}

// RawResponse is a non-JSON answer (CSV, proxied agent JSON...). Written as-is,
// with CORS and Cache-Control: no-store unless Headers override them.
type RawResponse struct {
	Status  int
	Headers map[string]string
	Body    []byte
}

// MarshalJSON encodes v like JavaScript's JSON.stringify: no HTML escaping and
// no trailing newline.
func MarshalJSON(v any) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(buf.Bytes(), []byte("\n")), nil
}

// acceptsGzip reports whether the client advertised gzip support.
func acceptsGzip(r *http.Request) bool {
	if r == nil {
		return false
	}
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		token := strings.TrimSpace(strings.SplitN(part, ";", 2)[0])
		if token == "gzip" || token == "*" {
			q := strings.SplitN(part, ";", 2)
			if len(q) == 2 && strings.ReplaceAll(strings.TrimSpace(q[1]), " ", "") == "q=0" {
				return false
			}
			return true
		}
	}
	return false
}

// gzipBytes compresses body; returns nil when compression fails.
func gzipBytes(body []byte) []byte {
	var buf bytes.Buffer
	zw, err := gzip.NewWriterLevel(&buf, gzip.BestSpeed)
	if err != nil {
		return nil
	}
	if _, err := zw.Write(body); err != nil {
		return nil
	}
	if err := zw.Close(); err != nil {
		return nil
	}
	return buf.Bytes()
}

// writeBody sends status + body; JSON bodies larger than gzipMinBytes are gzipped
// when the request accepts it (HEAD requests get headers only).
func writeBody(w http.ResponseWriter, r *http.Request, status int, body []byte, compressible bool) {
	h := w.Header()
	if compressible {
		h.Add("Vary", "Accept-Encoding")
		if len(body) >= gzipMinBytes && acceptsGzip(r) {
			if z := gzipBytes(body); z != nil {
				body = z
				h.Set("Content-Encoding", "gzip")
			}
		}
	}
	h.Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(status)
	if r == nil || r.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
}

// WriteJSON sends v as JSON with the legacy headers; extra headers override defaults.
func WriteJSON(w http.ResponseWriter, r *http.Request, status int, v any, extra map[string]string) {
	body, err := MarshalJSON(v)
	if err != nil {
		status = http.StatusInternalServerError
		body, _ = MarshalJSON(errorBody(status, InternalErrorMessage, nil))
		extra = nil
	}
	h := w.Header()
	SetCORS(h)
	h.Set("Content-Type", "application/json; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	for k, v := range extra {
		h.Set(k, v)
	}
	writeBody(w, r, status, body, true)
}

// errorBody builds {"hata":{"kod","mesaj"[,"ayrintilar"]}} with a stable key order.
func errorBody(status int, message string, details any) any {
	type errorPayload struct {
		Code    int    `json:"kod"`
		Message string `json:"mesaj"`
		Details any    `json:"ayrintilar,omitempty"`
	}
	return struct {
		Error errorPayload `json:"hata"`
	}{errorPayload{status, message, details}}
}

// WriteError sends an error body. Non-*Error values become a 500 with the generic message.
func WriteError(w http.ResponseWriter, r *http.Request, err error) {
	he := AsError(err)
	if he == nil {
		he = NewError(http.StatusInternalServerError, InternalErrorMessage)
	}
	WriteJSON(w, r, he.Status, errorBody(he.Status, he.Message, he.Details), he.Headers)
}

// WriteRaw sends a RawResponse (legacy HamCevap.gonder).
func WriteRaw(w http.ResponseWriter, r *http.Request, raw *RawResponse) {
	h := w.Header()
	SetCORS(h)
	h.Set("Cache-Control", "no-store")
	compressible := false
	for k, v := range raw.Headers {
		h.Set(k, v)
		if strings.EqualFold(k, "Content-Type") && strings.HasPrefix(v, "application/json") {
			compressible = true
		}
	}
	status := raw.Status
	if status == 0 {
		status = http.StatusOK
	}
	writeBody(w, r, status, raw.Body, compressible)
}

// ErrHandled is returned by a handler that already wrote the whole answer itself
// (streaming); Respond then writes nothing.
var ErrHandled = errors.New("httpkit: response already written")

// Respond writes a handler result: error → error body, *RawResponse → raw, else JSON 200.
func Respond(w http.ResponseWriter, r *http.Request, value any, err error) {
	switch {
	case errors.Is(err, ErrHandled):
		return
	case err != nil:
		WriteError(w, r, err)
	default:
		if raw, ok := value.(*RawResponse); ok {
			WriteRaw(w, r, raw)
			return
		}
		WriteJSON(w, r, http.StatusOK, value, nil)
	}
}

// WriteText sends a short plain-text answer (static file errors, like legacy metinGonder).
func WriteText(w http.ResponseWriter, status int, text string) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Content-Length", strconv.Itoa(len(text)))
	w.WriteHeader(status)
	_, _ = w.Write([]byte(text))
}

// ---------------------------------------------------------------------------
// CSV (legacy toCSV / csvHucre / csvCevap): UTF-8 BOM, CRLF line ends,
// RFC 4180 quoting; separator "," (virgul) or ";" (noktali_virgul).
// ---------------------------------------------------------------------------

// CSVSeparators maps the ?ayrac= query value to the separator.
var CSVSeparators = map[string]string{"virgul": ",", "noktali_virgul": ";"}

// CSVSeparatorNames is the legacy order used in error messages.
var CSVSeparatorNames = []string{"virgul", "noktali_virgul"}

const csvBOM = "\uFEFF"

// CSVCell renders one cell: nil → empty, objects → JSON, numbers like JS String().
// Quoted when it contains the separator, a quote, CR/LF or leading/trailing spaces.
func CSVCell(v any, sep string) string {
	if v == nil {
		return ""
	}
	var text string
	switch t := v.(type) {
	case string:
		text = t
	case bool:
		text = strconv.FormatBool(t)
	case float64:
		text = FormatNumber(t)
	case int:
		text = strconv.Itoa(t)
	case int64:
		text = strconv.FormatInt(t, 10)
	case json.Number:
		text = t.String()
	default:
		b, err := MarshalJSON(t)
		if err != nil {
			return ""
		}
		text = string(b)
	}
	needsQuote := strings.Contains(text, sep) || strings.ContainsAny(text, "\"\r\n") ||
		TrimJS(text) != text
	if needsQuote {
		return `"` + strings.ReplaceAll(text, `"`, `""`) + `"`
	}
	return text
}

// ToCSV renders rows (JSON-like maps) with the given columns (field names = headers).
func ToCSV(rows []map[string]any, columns []string, sep string) string {
	var b strings.Builder
	b.WriteString(csvBOM)
	line := func(values []any) {
		for i, v := range values {
			if i > 0 {
				b.WriteString(sep)
			}
			b.WriteString(CSVCell(v, sep))
		}
		b.WriteString("\r\n")
	}
	header := make([]any, len(columns))
	for i, c := range columns {
		header[i] = c
	}
	line(header)
	for _, row := range rows {
		values := make([]any, len(columns))
		for i, c := range columns {
			values[i] = row[c]
		}
		line(values)
	}
	return b.String()
}

// CSVResponse is a downloadable CSV file (legacy csvCevap).
func CSVResponse(fileName, text string) *RawResponse {
	return &RawResponse{Status: http.StatusOK, Headers: map[string]string{
		"Content-Type":        "text/csv; charset=utf-8",
		"Content-Disposition": `attachment; filename="` + fileName + `"`,
	}, Body: []byte(text)}
}

// ToRows converts a slice of structs (or anything JSON-encodable as an array of
// objects) into JSON-like maps, so CSV columns use the JSON field names.
func ToRows(v any) ([]map[string]any, error) {
	b, err := MarshalJSON(v)
	if err != nil {
		return nil, err
	}
	var rows []map[string]any
	if err := json.Unmarshal(b, &rows); err != nil {
		return nil, err
	}
	return rows, nil
}

// FormatNumber formats a float64 like JavaScript's Number#toString.
func FormatNumber(f float64) string {
	b, err := json.Marshal(f)
	if err != nil { // NaN / Inf: JS prints these names
		switch {
		case f != f:
			return "NaN"
		case f > 0:
			return "Infinity"
		default:
			return "-Infinity"
		}
	}
	return string(b)
}
