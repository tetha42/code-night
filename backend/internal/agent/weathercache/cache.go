// Package weathercache keeps the "last known weather" per hour (requirement 3.5):
// in memory and on disk (AGENT_DATA_DIR/son-hava.json, written atomically).
// When live weather cannot be fetched the agent falls back to this cache:
// same hour → nearest earlier hour → nearest later hour → nothing.
package weathercache

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"sync"
	"time"
)

// FileName is the cache file inside the agent data directory.
const FileName = "son-hava.json"

// Record is one weather row for a district and hour (core /ic/hava).
type Record struct {
	District     string  `json:"ilce"`
	Hour         *int    `json:"saat,omitempty"`
	Time         string  `json:"zaman,omitempty"`
	SnowCm       float64 `json:"kar_cm"`
	WindKmh      float64 `json:"ruzgar_kmh"`
	TemperatureC float64 `json:"sicaklik_c"`
}

// BodyRecord is the trimmed form sent to the core in request bodies. Hour/time are
// dropped so the core does not skip a 09:00 record used for a 10:00 query.
type BodyRecord struct {
	District     string  `json:"ilce"`
	SnowCm       float64 `json:"kar_cm"`
	WindKmh      float64 `json:"ruzgar_kmh"`
	TemperatureC float64 `json:"sicaklik_c"`
}

// ForBody converts records to the request-body form (legacy govdeHavasi).
func ForBody(records []Record) []BodyRecord {
	out := make([]BodyRecord, 0, len(records))
	for _, r := range records {
		out = append(out, BodyRecord{r.District, r.SnowCm, r.WindKmh, r.TemperatureC})
	}
	return out
}

// Entry is the stored data of one hour.
type Entry struct {
	Taken   string   `json:"alindi"` // RFC 3339 with millis, UTC
	Records []Record `json:"kayitlar"`
}

// Found is a lookup result: the entry plus the hour it really belongs to.
type Found struct {
	DataHour int
	Entry
}

// Summary is the /health view of the cache.
type Summary struct {
	HourCount int    `json:"saat_sayisi"`
	Taken     string `json:"alindi"`
}

type diskFile struct {
	Version int               `json:"surum"`
	Hours   map[string]*Entry `json:"saatler"`
}

// Cache is safe for concurrent use.
type Cache struct {
	path  string
	now   func() time.Time
	log   func(name string, fields map[string]any)
	mu    sync.RWMutex
	hours map[int]Entry
	wmu   sync.Mutex // serializes disk writes
}

// Option customizes a Cache.
type Option func(*Cache)

// WithClock replaces the time source.
func WithClock(now func() time.Time) Option { return func(c *Cache) { c.now = now } }

// WithLog sets the logger for disk problems.
func WithLog(log func(string, map[string]any)) Option { return func(c *Cache) { c.log = log } }

// New creates a cache persisted at path ("" = memory only).
func New(path string, opts ...Option) *Cache {
	c := &Cache{path: path, now: time.Now, log: func(string, map[string]any) {}, hours: map[int]Entry{}}
	for _, o := range opts {
		o(c)
	}
	return c
}

// Load reads the disk file. A missing or corrupt file means an empty start (never fatal).
// It returns the number of hours loaded.
func (c *Cache) Load() int {
	if c.path == "" {
		return 0
	}
	raw, err := os.ReadFile(c.path)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			c.log("son_hava_okunamadi", map[string]any{"hata": err.Error()})
		}
		return 0
	}
	var file diskFile
	if err := json.Unmarshal(raw, &file); err != nil {
		c.log("son_hava_okunamadi", map[string]any{"hata": err.Error()})
		return 0
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	for key, entry := range file.Hours {
		hour, err := strconv.Atoi(key)
		if err != nil || hour < 0 || hour > 23 || entry == nil || entry.Taken == "" || entry.Records == nil {
			continue
		}
		c.hours[hour] = *entry
	}
	return len(c.hours)
}

func (c *Cache) stamp() string { return c.now().UTC().Format("2006-01-02T15:04:05.000Z") }

// Save stores one hour's records and persists the cache.
func (c *Cache) Save(hour int, records []Record) {
	c.mu.Lock()
	c.hours[hour] = Entry{Taken: c.stamp(), Records: records}
	c.mu.Unlock()
	c.persist()
}

var hourInTime = regexp.MustCompile(`T(\d{2}):`)

func hourOf(r Record) (int, bool) {
	if r.Hour != nil {
		return *r.Hour, true
	}
	if m := hourInTime.FindStringSubmatch(r.Time); m != nil {
		h, _ := strconv.Atoi(m[1])
		return h, true
	}
	return 0, false
}

// SaveAll groups a full 24-hour listing by hour and stores every group.
func (c *Cache) SaveAll(records []Record) {
	groups := map[int][]Record{}
	for _, r := range records {
		if h, ok := hourOf(r); ok {
			groups[h] = append(groups[h], r)
		}
	}
	taken := c.stamp()
	c.mu.Lock()
	for h, list := range groups {
		c.hours[h] = Entry{Taken: taken, Records: list}
	}
	c.mu.Unlock()
	c.persist()
}

// Find returns the record set for hour: same hour, else nearest earlier, else nearest later.
func (c *Cache) Find(hour int) (Found, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if e, ok := c.hours[hour]; ok {
		return Found{hour, e}, true
	}
	for h := hour - 1; h >= 0; h-- {
		if e, ok := c.hours[h]; ok {
			return Found{h, e}, true
		}
	}
	for h := hour + 1; h <= 23; h++ {
		if e, ok := c.hours[h]; ok {
			return Found{h, e}, true
		}
	}
	return Found{}, false
}

// Summary describes the cache, or nil when it is empty.
func (c *Cache) Summary() *Summary {
	c.mu.RLock()
	defer c.mu.RUnlock()
	if len(c.hours) == 0 {
		return nil
	}
	latest := ""
	for _, e := range c.hours {
		if e.Taken > latest {
			latest = e.Taken
		}
	}
	return &Summary{HourCount: len(c.hours), Taken: latest}
}

// persist writes a temp file then renames it: a half-written file never appears.
func (c *Cache) persist() {
	if c.path == "" {
		return
	}
	c.mu.RLock()
	file := diskFile{Version: 1, Hours: map[string]*Entry{}}
	keys := make([]int, 0, len(c.hours))
	for h := range c.hours {
		keys = append(keys, h)
	}
	sort.Ints(keys)
	for _, h := range keys {
		e := c.hours[h]
		file.Hours[strconv.Itoa(h)] = &e
	}
	c.mu.RUnlock()
	raw, err := json.Marshal(file)
	if err != nil {
		c.log("son_hava_yazilamadi", map[string]any{"hata": err.Error()})
		return
	}
	c.wmu.Lock()
	defer c.wmu.Unlock()
	if err := writeAtomic(c.path, raw); err != nil {
		c.log("son_hava_yazilamadi", map[string]any{"hata": err.Error()})
	}
}

func writeAtomic(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, filepath.Base(path)+".*.tmp")
	if err != nil {
		return err
	}
	name := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		os.Remove(name)
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(name)
		return err
	}
	if err := os.Rename(name, path); err != nil {
		os.Remove(name)
		return err
	}
	return nil
}

// Weather status kinds (legacy havaDurumu.tur).
const (
	StatusFresh     = "guncel"
	StatusLastKnown = "son_bilinen"
	StatusNone      = "yok"
)

// Status says where the weather used for an answer came from (legacy havaDurumu).
// Now is the clock reading used for age labels ("az önce alındı"); never serialized.
type Status struct {
	Kind          string `json:"tur"`
	DataHour      *int   `json:"veri_saati,omitempty"`
	RequestedHour *int   `json:"istenen_saat,omitempty"`
	Taken         string `json:"alindi,omitempty"`
	Reason        string `json:"neden,omitempty"`
	Now           int64  `json:"-"` // unix millis
}
