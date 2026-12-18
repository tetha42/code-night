// Package seedaudit audits settlement and road seed data BEFORE it is written
// to the database (scenario S5 "dirty data"). It is an exact port of the legacy
// backend/veri-denetimi.js: it never stops at the first problem, never panics
// on any input and produces the same report text.
//
// Issue kinds: tekrar (duplicate id), eksik (missing field), gecersiz (wrong
// type or range), tutarsiz (record contradicts itself or another record).
// Severity: hata (record is NOT imported) or uyari (imported, but reported).
package seedaudit

import (
	"fmt"
	"math"
	"strings"
)

// Issue kinds (legacy "tur").
const (
	KindDuplicate    = "tekrar"
	KindMissing      = "eksik"
	KindInvalid      = "gecersiz"
	KindInconsistent = "tutarsiz"
)

// Severities (legacy "onem").
const (
	SeverityError   = "hata"
	SeverityWarning = "uyari"
)

// Range is an inclusive numeric bound; use math.Inf for an open side.
type Range struct{ Min, Max float64 }

// Bounds are the plausible ranges for Bitlis province and surroundings
// (legacy SINIRLAR). Values outside are treated as typos.
var Bounds = struct {
	AltitudeM, Lat, Lon, LengthKm Range
}{
	AltitudeM: Range{0, 4500}, // Süphan peak is 4058 m
	Lat:       Range{37.5, 39.5},
	Lon:       Range{41.0, 43.5},
	LengthKm:  Range{math.Inf(-1), 300},
}

// Issue is one problem found. JSON keys match the legacy report.
type Issue struct {
	File     string `json:"dosya"`
	Record   string `json:"kayit"`
	Severity string `json:"onem"`
	Kind     string `json:"tur"`
	Problem  string `json:"sorun"`
}

// Report is the audit result. Settlements and Roads hold the CLEAN records
// (raw decoded JSON objects; settlements carry the added "tur" key) in file
// order, ready to be imported.
type Report struct {
	Settlements  []map[string]any `json:"yerlesimler"`
	Roads        []map[string]any `json:"yollar"`
	Issues       []Issue          `json:"sorunlar"`
	ErrorCount   int              `json:"hata_sayisi"`
	WarningCount int              `json:"uyari_sayisi"`
}

// HasErrors reports whether at least one record was rejected.
func (r Report) HasErrors() bool { return r.ErrorCount > 0 }

type collector struct{ report *Report }

func (c collector) add(file, rec, severity, kind, problem string) {
	c.report.Issues = append(c.report.Issues, Issue{file, rec, severity, kind, problem})
	if severity == SeverityError {
		c.report.ErrorCount++
	} else {
		c.report.WarningCount++
	}
}

// numberProblem checks a numeric field; nil means the value is fine.
func numberProblem(value any, name string, rng Range, positive bool) *Issue {
	if isBlank(present(value)) {
		return &Issue{Kind: KindMissing, Problem: name + " alanı yok ya da boş"}
	}
	if !isFiniteNumber(value) {
		return &Issue{Kind: KindInvalid, Problem: fmt.Sprintf("%s sayı değil: %s", name, show(value))}
	}
	f := value.(float64)
	if positive && f <= 0 {
		return &Issue{Kind: KindInvalid, Problem: fmt.Sprintf("%s sıfırdan büyük olmalı: %s", name, jsNumber(f))}
	}
	if f < rng.Min || f > rng.Max {
		return &Issue{Kind: KindInvalid, Problem: fmt.Sprintf("%s aralık dışında (%s–%s): %s",
			name, jsNumber(rng.Min), jsNumber(rng.Max), jsNumber(f))}
	}
	return nil
}

func duplicateText(diffs []string) string {
	if len(diffs) == 0 {
		return "aynı id birden fazla kez var (birebir kopya)"
	}
	return "aynı id birden fazla kez var; farklı alanlar: " + strings.Join(diffs, ", ")
}

// Audit checks already-decoded JSON (the result of json.Unmarshal into any).
// settlements must be { merkezler: [...], koyler: [...] }; roads a JSON array.
// It never panics, whatever the input is.
func Audit(settlements, roads any) Report {
	report := Report{Settlements: []map[string]any{}, Roads: []map[string]any{}, Issues: []Issue{}}
	c := collector{&report}
	clean, rejected := auditSettlements(settlements, c)
	auditRoads(roads, clean, rejected, c)
	return report
}

// settlementSet is the clean settlements in file order plus an id index.
type settlementSet struct {
	order []record
	byID  map[string]record
}

func auditSettlements(root any, c collector) (settlementSet, map[string]bool) {
	clean := settlementSet{byID: map[string]record{}}
	rejected := map[string]bool{}
	seen := map[string]record{}
	obj, ok := root.(map[string]any)
	if !ok {
		c.add("yerlesimler", "(dosya)", SeverityError, KindInvalid, "kök { merkezler, koyler } nesnesi olmalı")
		return clean, rejected
	}
	for _, g := range []struct{ group, kind string }{{"merkezler", "merkez"}, {"koyler", "koy"}} {
		list, isList := obj[g.group].([]any)
		if !isList {
			c.add("yerlesimler", "("+g.group+")", SeverityError, KindMissing, g.group+" dizisi yok")
			continue
		}
		for i, item := range list {
			auditSettlement(item, g.group, i, g.kind, seen, &clean, rejected, c)
		}
	}
	c.report.Settlements = append(c.report.Settlements, toMaps(clean.order)...)
	return clean, rejected
}

func toMaps(rs []record) []map[string]any { return append([]map[string]any{}, rs...) }

func auditSettlement(item any, group string, index int, kind string, seen map[string]record,
	clean *settlementSet, rejected map[string]bool, c collector) {
	id := fmt.Sprintf("(%s[%d])", group, index)
	fail := func(k, p string) { c.add("yerlesimler", id, SeverityError, k, p) }
	y, ok := item.(map[string]any)
	if !ok {
		fail(KindInvalid, "kayıt nesne değil: "+show(item))
		return
	}
	rawID, isString := y["id"].(string)
	if isBlank(y["id"]) || !isString {
		fail(KindMissing, "id alanı yok ya da metin değil: "+show(field(y, "id")))
		return
	}
	id = rawID
	if first, dup := seen[rawID]; dup {
		fail(KindDuplicate, duplicateText(diffs(first, y)))
		return
	}
	seen[rawID] = y
	before := c.report.ErrorCount
	if isBlank(y["ad"]) {
		fail(KindMissing, "ad alanı yok ya da boş")
	}
	if isBlank(y["ilce"]) {
		fail(KindMissing, "ilce alanı yok ya da boş")
	}
	for _, f := range []struct {
		name string
		rng  Range
	}{{"rakim_m", Bounds.AltitudeM}, {"lat", Bounds.Lat}, {"lon", Bounds.Lon}} {
		if p := numberProblem(field(y, f.name), f.name, f.rng, false); p != nil {
			fail(p.Kind, p.Problem)
		}
	}
	if kind == "koy" {
		pop := y["nufus"]
		n, isNum := pop.(float64)
		switch {
		case isBlank(pop):
			c.add("yerlesimler", id, SeverityWarning, KindMissing, "nufus alanı yok ya da boş (köy nüfusu bilinmiyor)")
		case !isNum || n != math.Trunc(n) || math.IsInf(n, 0) || n < 0:
			fail(KindInvalid, "nufus negatif olmayan tam sayı olmalı: "+show(pop))
		}
	} else if y["hastane"] != true {
		c.add("yerlesimler", id, SeverityWarning, KindInconsistent,
			"ilçe merkezinde hastane işareti yok: "+show(field(y, "hastane")))
	}
	if c.report.ErrorCount != before {
		rejected[rawID] = true
		return
	}
	stored := make(record, len(y)+1)
	for k, v := range y {
		stored[k] = v
	}
	stored["tur"] = kind
	clean.order = append(clean.order, stored)
	clean.byID[rawID] = stored
}

// diffs lists fields that differ between two records ("ad: A ≠ B").
func diffs(first, next record) []string {
	keys := map[string]bool{}
	for k := range first {
		keys[k] = true
	}
	for k := range next {
		keys[k] = true
	}
	names := sortedKeys(keys)
	var out []string
	for _, k := range names {
		a, b := field(first, k), field(next, k)
		if jsonString(a) != jsonString(b) {
			out = append(out, fmt.Sprintf("%s: %s ≠ %s", k, show(a), show(b)))
		}
	}
	return out
}
