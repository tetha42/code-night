package seedaudit

import (
	"fmt"
	"sort"
	"strings"
)

var (
	roadStatuses = []string{"acik", "riskli", "kapali"}
	roadTypes    = []string{"asfalt", "stabilize", "toprak"}
)

func sortedKeys(set map[string]bool) []string {
	out := make([]string, 0, len(set))
	for k := range set {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func oneOf(x any, list []string) bool {
	s, ok := x.(string)
	if !ok {
		return false
	}
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}

// auditRoads validates the roads file: a JSON array of road objects.
func auditRoads(root any, settlements settlementSet, rejected map[string]bool, c collector) {
	list, ok := root.([]any)
	if !ok {
		c.add("yollar", "(dosya)", SeverityError, KindInvalid, "kök bir dizi olmalı")
		return
	}
	districts := map[string]bool{}
	for _, s := range settlements.order {
		if k, ok := looseKey(s["ilce"]); ok {
			districts[k] = true
		}
	}
	seen := map[string]record{}
	for i, item := range list {
		if clean := auditRoad(item, i, settlements, rejected, districts, seen, c); clean != nil {
			c.report.Roads = append(c.report.Roads, clean)
		}
	}
}

func auditRoad(item any, index int, settlements settlementSet, rejected map[string]bool,
	districts map[string]bool, seen map[string]record, c collector) record {
	id := fmt.Sprintf("(yollar[%d])", index)
	fail := func(k, p string) { c.add("yollar", id, SeverityError, k, p) }
	r, ok := item.(map[string]any)
	if !ok {
		fail(KindInvalid, "kayıt nesne değil: "+show(item))
		return nil
	}
	rawID, isString := r["id"].(string)
	if isBlank(r["id"]) || !isString {
		fail(KindMissing, "id alanı yok ya da metin değil: "+show(field(r, "id")))
		return nil
	}
	id = rawID
	if first, dup := seen[rawID]; dup {
		fail(KindDuplicate, duplicateText(diffs(first, r)))
		return nil
	}
	seen[rawID] = r
	before := c.report.ErrorCount
	for _, end := range []string{"baslangic", "bitis"} {
		v := r[end]
		if isBlank(v) {
			fail(KindMissing, end+" alanı yok ya da boş")
			continue
		}
		name, _ := v.(string)
		if _, known := settlements.byID[name]; !known || !isStringValue(v) {
			why := "dosyada olmayan"
			if isStringValue(v) && rejected[name] {
				why = "kaydı hatalı olduğu için alınmayan"
			}
			fail(KindInconsistent, fmt.Sprintf("%s %s bir yerleşimi gösteriyor: %s", end, why, show(v)))
		}
	}
	if !isBlank(r["baslangic"]) && strictEqual(r["baslangic"], r["bitis"]) {
		fail(KindInconsistent, "başlangıç ve bitiş aynı yerleşim: "+plain(r["baslangic"]))
	}
	if p := numberProblem(field(r, "uzunluk_km"), "uzunluk_km", Bounds.LengthKm, true); p != nil {
		fail(p.Kind, p.Problem)
	}
	altIssue := numberProblem(field(r, "en_yuksek_rakim_m"), "en_yuksek_rakim_m", Bounds.AltitudeM, false)
	if altIssue != nil {
		fail(altIssue.Kind, altIssue.Problem)
	}
	checkEnum(r, "tip", roadTypes, fail)
	checkEnum(r, "durum", roadStatuses, fail)
	if isBlank(r["hava_bolgesi"]) {
		fail(KindMissing, "hava_bolgesi alanı yok ya da boş")
	} else if k, _ := looseKey(r["hava_bolgesi"]); len(districts) > 0 && !districts[k] {
		fail(KindInconsistent, "hava_bolgesi bilinen bir ilçe değil: "+show(r["hava_bolgesi"]))
	}
	if altIssue == nil {
		warnLowAltitude(r, rawID, settlements, c)
	}
	if c.report.ErrorCount != before {
		return nil
	}
	return r
}

func isStringValue(x any) bool { _, ok := x.(string); return ok }

func checkEnum(r record, name string, allowed []string, fail func(kind, problem string)) {
	v := r[name]
	if isBlank(v) {
		fail(KindMissing, name+" alanı yok ya da boş")
	} else if !oneOf(v, allowed) {
		fail(KindInvalid, fmt.Sprintf("%s %s geçersiz (%s)", name, show(v), strings.Join(allowed, " / ")))
	}
}

// warnLowAltitude: a road's highest point cannot be below the settlements it
// connects (warning only; the record is still imported).
func warnLowAltitude(r record, id string, settlements settlementSet, c collector) {
	peak := r["en_yuksek_rakim_m"].(float64)
	for _, end := range []string{"baslangic", "bitis"} {
		name, _ := r[end].(string)
		s, ok := settlements.byID[name]
		if !ok {
			continue
		}
		if alt, _ := s["rakim_m"].(float64); peak < alt {
			c.add("yollar", id, SeverityWarning, KindInconsistent, fmt.Sprintf(
				"en yüksek rakım %s m, ucundaki %s yerleşiminden (%s m) alçak",
				jsNumber(peak), plain(s["ad"]), jsNumber(alt)))
		}
	}
}
