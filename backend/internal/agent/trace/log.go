// Package trace is the agent's step log (requirement 3.4). Every step is written as
// one JSON line to the sink (stdout), kept in an in-memory ring buffer
// (GET /adimlar) and attached to the answer (`adimlar`).
// Secrets are NEVER logged: fields named like keys/tokens are dropped and known
// secret values are masked before anything is written.
package trace

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"
)

var secretField = regexp.MustCompile(`(?i)anahtar|api[_-]?key|authorization|x-api-key|secret|token`)

// Fields is the free-form payload of a step.
type Fields map[string]any

// Log is the process-wide step log. Safe for concurrent use.
type Log struct {
	mu       sync.Mutex
	capacity int
	sink     func(line string)
	secrets  []string
	buffer   []map[string]any
}

// Options configures a Log.
type Options struct {
	Capacity int               // ring buffer size, default 500
	Sink     func(line string) // default: stdout
	Secrets  []string          // values to mask (values shorter than 4 chars are ignored)
}

// New builds a Log.
func New(opt Options) *Log {
	if opt.Capacity <= 0 {
		opt.Capacity = 500
	}
	if opt.Sink == nil {
		opt.Sink = func(line string) { _, _ = io.WriteString(os.Stdout, line+"\n") }
	}
	l := &Log{capacity: opt.Capacity, sink: opt.Sink}
	for _, s := range opt.Secrets {
		if len(s) >= 4 {
			l.secrets = append(l.secrets, s)
		}
	}
	return l
}

// sanitize drops secret-named fields (recursively).
func sanitize(v any) any {
	switch t := v.(type) {
	case map[string]any:
		out := make(map[string]any, len(t))
		for k, val := range t {
			if secretField.MatchString(k) {
				continue
			}
			out[k] = sanitize(val)
		}
		return out
	case []any:
		for i := range t {
			t[i] = sanitize(t[i])
		}
		return t
	}
	return v
}

// Record writes one record and returns its sanitized copy.
func (l *Log) Record(rec map[string]any) map[string]any {
	// round-trip through JSON so typed values (structs, ints) become plain data
	raw, err := json.Marshal(rec)
	if err != nil {
		raw = []byte(fmt.Sprintf(`{"ad":"log_hatasi","hata":%q}`, err.Error()))
	}
	var generic map[string]any
	_ = json.Unmarshal(raw, &generic)
	clean := sanitize(generic).(map[string]any)
	line, _ := json.Marshal(clean)
	text := string(line)
	for _, s := range l.secrets {
		quoted, _ := json.Marshal(s)
		text = strings.ReplaceAll(text, string(quoted[1:len(quoted)-1]), "***")
		text = strings.ReplaceAll(text, s, "***")
	}
	_ = json.Unmarshal([]byte(text), &clean)

	l.mu.Lock()
	defer l.mu.Unlock()
	func() {
		defer func() { _ = recover() }() // a broken sink must never stop the service
		l.sink(text)
	}()
	l.buffer = append(l.buffer, clean)
	if len(l.buffer) > l.capacity {
		l.buffer = append([]map[string]any(nil), l.buffer[len(l.buffer)-l.capacity:]...)
	}
	return clean
}

// Last returns the n most recent records (1..capacity).
func (l *Log) Last(n int) []map[string]any {
	l.mu.Lock()
	defer l.mu.Unlock()
	if n < 1 {
		n = 1
	}
	if n > l.capacity {
		n = l.capacity
	}
	if n > len(l.buffer) {
		n = len(l.buffer)
	}
	return append([]map[string]any{}, l.buffer[len(l.buffer)-n:]...)
}

// Event logs a request-independent event (startup, warm-up, unexpected error).
func (l *Log) Event(name string, fields Fields) {
	rec := map[string]any{"zaman": now(), "izleme": "servis", "sira": 0, "ad": name}
	for k, v := range fields {
		rec[k] = v
	}
	l.Record(rec)
}

func now() string { return time.Now().UTC().Format("2006-01-02T15:04:05.000Z") }

// NewID returns a short random trace id.
func NewID() string {
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// Trace collects the steps of one question: sequence numbers, durations, short summaries.
type Trace struct {
	log   *Log
	ID    string
	mu    sync.Mutex
	seq   int
	steps []map[string]any
}

// Start begins a trace. An empty id gets a random one.
func (l *Log) Start(id string) *Trace {
	if id == "" {
		id = NewID()
	}
	return &Trace{log: l, ID: id}
}

// Add records a finished step.
func (t *Trace) Add(name string, fields Fields, d time.Duration) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.seq++
	rec := map[string]any{
		"zaman": now(), "izleme": t.ID, "sira": t.seq, "ad": name, "sure_ms": d.Milliseconds(),
	}
	for k, v := range fields {
		rec[k] = v
	}
	clean := t.log.Record(rec)
	short := make(map[string]any, len(clean))
	for k, v := range clean {
		if k != "zaman" && k != "izleme" {
			short[k] = v
		}
	}
	t.steps = append(t.steps, short)
}

// Note records an instantaneous step.
func (t *Trace) Note(name string, fields Fields) { t.Add(name, fields, 0) }

// Steps returns the steps recorded so far (for the answer's `adimlar`).
func (t *Trace) Steps() []map[string]any {
	t.mu.Lock()
	defer t.mu.Unlock()
	return append([]map[string]any{}, t.steps...)
}

// Kinded is implemented by errors that carry a failure kind (hata_turu).
type Kinded interface{ Kind() string }

// Step times fn and records it as `name` with status tamam/hata. summarize may be nil.
func Step[T any](t *Trace, name string, input any, fn func() (T, error), summarize func(T) any) (T, error) {
	start := time.Now()
	result, err := fn()
	d := time.Since(start)
	f := Fields{}
	if input != nil {
		f["girdi"] = input
	}
	if err != nil {
		f["durum"] = "hata"
		f["hata"] = err.Error()
		var kind any
		var k Kinded
		if errors.As(err, &k) {
			kind = k.Kind()
		}
		f["hata_turu"] = kind
		t.Add(name, f, d)
		return result, err
	}
	f["durum"] = "tamam"
	if summarize != nil {
		f["ozet"] = summarize(result)
	}
	t.Add(name, f, d)
	return result, nil
}
