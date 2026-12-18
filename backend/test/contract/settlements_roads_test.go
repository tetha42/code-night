//go:build contract

package contract_test

import (
	"net/url"
	"sort"
	"strings"
	"testing"
)

func TestHealthAndMeta(t *testing.T) {
	t.Run("GET /api/health", func(t *testing.T) {
		r := get(t, "/api/health")
		wantStatus(t, r, 200)
		equalJSON(t, r.JSON(), `{"ok":true}`, "body")
		if !strings.Contains(r.Header.Get("Content-Type"), "application/json") {
			t.Fatalf("content-type = %q", r.Header.Get("Content-Type"))
		}
		if r.Header.Get("Access-Control-Allow-Origin") != "*" {
			t.Fatalf("missing CORS origin header")
		}
	})
	t.Run("GET /health is open and names the service", func(t *testing.T) {
		r := get(t, "/health")
		wantStatus(t, r, 200)
		if path(r.JSON(), "ok") != true || path(r.JSON(), "servis") != "cekirdek" {
			t.Fatalf("body = %s", r.Body)
		}
	})
	t.Run("GET /api/meta", func(t *testing.T) {
		m := object(t, getOK(t, "/api/meta"), "meta")
		if len(list(t, m["ilceler"], "ilceler")) != 7 || !strings.Contains(text2(m["ilceler"]), "Güroymak") {
			t.Fatalf("ilceler = %v", m["ilceler"])
		}
		equalJSON(t, m["durumlar"], `["acik","riskli","kapali"]`, "durumlar")
		equalJSON(t, m["tipler"], `["asfalt","stabilize","toprak"]`, "tipler")
		if len(list(t, m["hava_bolgeleri"], "hava_bolgeleri")) != 7 {
			t.Fatalf("hava_bolgeleri = %v", m["hava_bolgeleri"])
		}
	})
}

func text2(v any) string {
	var sb strings.Builder
	for _, x := range v.([]any) {
		sb.WriteString(text(x) + "|")
	}
	return sb.String()
}

func TestSettlementsList(t *testing.T) {
	all := list(t, getOK(t, "/api/yerlesimler"), "yerlesimler")
	if len(all) != 23 {
		t.Fatalf("settlements = %d, want 23", len(all))
	}
	find := func(id string) any {
		for _, y := range all {
			if path(y, "id") == id {
				return y
			}
		}
		t.Fatalf("settlement %s missing", id)
		return nil
	}
	m, k := find("M"), find("K01")
	if path(m, "tur") != "merkez" || path(m, "hastane") != true || path(m, "nufus") != nil {
		t.Fatalf("M = %v", m)
	}
	if path(k, "tur") != "koy" || path(k, "hastane") != false || num(path(k, "nufus")) != 410 {
		t.Fatalf("K01 = %v", k)
	}
	hasKeys(t, k, "K01", "id", "ad", "ilce", "tur", "rakim_m", "lat", "lon", "hastane", "nufus")
	if _, present := k.(map[string]any)["nufus"]; !present || path(m, "nufus") != nil {
		t.Fatalf("nufus must be present and null for centres")
	}
}

func TestSettlementsFilters(t *testing.T) {
	merkez := list(t, getOK(t, "/api/yerlesimler?ilce=Merkez"), "ilce")
	if len(merkez) <= 1 {
		t.Fatalf("Merkez filter returned %d", len(merkez))
	}
	for _, y := range merkez {
		if path(y, "ilce") != "Merkez" {
			t.Fatalf("wrong ilce %v", y)
		}
	}
	if n := len(list(t, getOK(t, "/api/yerlesimler?ilce="+url.QueryEscape("Güroymak")), "g")); n < 1 {
		t.Fatalf("Güroymak filter empty")
	}
	if n := len(list(t, getOK(t, "/api/yerlesimler?tur=merkez"), "m")); n != 7 {
		t.Fatalf("merkez = %d", n)
	}
	if n := len(list(t, getOK(t, "/api/yerlesimler?tur=koy"), "k")); n != 16 {
		t.Fatalf("koy = %d", n)
	}
	equalJSON(t, getOK(t, "/api/yerlesimler?ilce=Yok"), `[]`, "unknown ilce")
}

func TestSettlementsSorting(t *testing.T) {
	asc := list(t, getOK(t, "/api/yerlesimler?sirala=rakim"), "rakim asc")
	for i := 1; i < len(asc); i++ {
		if num(path(asc[i-1], "rakim_m")) > num(path(asc[i], "rakim_m")) {
			t.Fatalf("rakim asc broken at %d", i)
		}
	}
	desc := list(t, getOK(t, "/api/yerlesimler?sirala=rakim&yon=desc"), "rakim desc")
	for i := 1; i < len(desc); i++ {
		if num(path(desc[i-1], "rakim_m")) < num(path(desc[i], "rakim_m")) {
			t.Fatalf("rakim desc broken at %d", i)
		}
	}
	for _, dir := range []string{"asc", "desc"} {
		l := list(t, getOK(t, "/api/yerlesimler?sirala=nufus&yon="+dir), "nufus")
		filled := 0
		for _, y := range l {
			if path(y, "nufus") != nil {
				filled++
			}
		}
		if filled != 16 {
			t.Fatalf("%s: %d with population, want 16", dir, filled)
		}
		for i, y := range l {
			if i >= 16 && path(y, "nufus") != nil {
				t.Fatalf("%s: null population not last (index %d)", dir, i)
			}
			if i >= 1 && i < 16 {
				a, b := num(path(l[i-1], "nufus")), num(path(y, "nufus"))
				if (dir == "asc" && a > b) || (dir == "desc" && a < b) {
					t.Fatalf("%s: nufus order broken at %d", dir, i)
				}
			}
		}
	}
	names := field(t, list(t, getOK(t, "/api/yerlesimler?sirala=ad"), "ad"), "ad")
	if !turkishSorted(names) {
		t.Fatalf("names not in Turkish alphabetical order: %v", names)
	}
}

// turkishSorted checks ordering by the Turkish alphabet (case-insensitive).
func turkishSorted(names []string) bool {
	const alphabet = "abcçdefgğhıijklmnoöprsştuüvyz"
	rank := func(r rune) int {
		if i := strings.IndexRune(alphabet, r); i >= 0 {
			return i
		}
		return 100 + int(r)
	}
	lower := func(s string) []rune {
		return []rune(strings.ToLower(strings.NewReplacer("I", "ı", "İ", "i").Replace(s)))
	}
	for i := 1; i < len(names); i++ {
		a, b := lower(names[i-1]), lower(names[i])
		for x := 0; x < len(a) && x < len(b); x++ {
			if a[x] != b[x] {
				if rank(a[x]) > rank(b[x]) {
					return false
				}
				break
			}
		}
	}
	return true
}

func TestSettlementsRejectBadQuery(t *testing.T) {
	for _, q := range []string{"sirala=boy", "sirala=rakim&yon=yukari", "tur=sehir"} {
		wantError(t, get(t, "/api/yerlesimler?"+q), 400)
	}
}

func TestSettlementDetail(t *testing.T) {
	d := object(t, getOK(t, "/api/yerlesimler/M"), "detail")
	if d["id"] != "M" {
		t.Fatalf("id = %v", d["id"])
	}
	roads, neighbours := list(t, d["bagli_yollar"], "bagli_yollar"), list(t, d["komsular"], "komsular")
	if len(roads) == 0 || len(roads) != len(neighbours) {
		t.Fatalf("roads=%d neighbours=%d", len(roads), len(neighbours))
	}
	for _, y := range roads {
		if path(y, "baslangic") != "M" && path(y, "bitis") != "M" {
			t.Fatalf("road %v does not touch M", y)
		}
		if path(y, "komsu", "id") == "M" {
			t.Fatalf("neighbour is the settlement itself")
		}
		keys := []string{}
		for key := range object(t, path(y, "komsu"), "komsu") {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		wantStrings(t, keys, []string{"ad", "id", "ilce", "tur"}, "komsu keys")
		if path(y, "baslangic_ad") == nil || path(y, "bitis_ad") == nil {
			t.Fatalf("road lacks endpoint names")
		}
	}
	hasKeys(t, neighbours[0], "komsu", "id", "ad", "ilce", "tur", "rakim_m", "yol_id", "uzunluk_km", "durum")
	expected := 0
	for _, y := range list(t, getOK(t, "/api/yollar"), "yollar") {
		if path(y, "baslangic") == "M" || path(y, "bitis") == "M" {
			expected++
		}
	}
	if len(roads) != expected {
		t.Fatalf("bagli_yollar = %d, want %d", len(roads), expected)
	}
	wantError(t, get(t, "/api/yerlesimler/YOK99"), 404)
}

func TestRoadsList(t *testing.T) {
	all := list(t, getOK(t, "/api/yollar"), "yollar")
	if len(all) != 30 {
		t.Fatalf("roads = %d, want 30", len(all))
	}
	hasKeys(t, all[0], "yol", "id", "baslangic", "bitis", "baslangic_ad", "bitis_ad", "uzunluk_km",
		"tip", "en_yuksek_rakim_m", "hava_bolgesi", "durum")
}

func TestRoadFilters(t *testing.T) {
	all := list(t, getOK(t, "/api/yollar"), "yollar")
	for _, status := range []string{"acik", "riskli", "kapali"} {
		want := 0
		for _, y := range all {
			if path(y, "durum") == status {
				want++
			}
		}
		got := list(t, getOK(t, "/api/yollar?durum="+status), status)
		if len(got) != want {
			t.Fatalf("durum=%s: %d, want %d", status, len(got), want)
		}
	}
	for _, y := range list(t, getOK(t, "/api/yollar?tip=toprak"), "toprak") {
		if path(y, "tip") != "toprak" {
			t.Fatalf("tip filter leaked %v", y)
		}
	}
	zone := list(t, getOK(t, "/api/yollar?hava_bolgesi="+url.QueryEscape("Güroymak")), "zone")
	if len(zone) == 0 {
		t.Fatalf("hava_bolgesi filter empty")
	}
	for _, y := range zone {
		if path(y, "hava_bolgesi") != "Güroymak" {
			t.Fatalf("zone filter leaked %v", y)
		}
	}
	for _, y := range list(t, getOK(t, "/api/yollar?tip=asfalt&durum=acik"), "combined") {
		if path(y, "tip") != "asfalt" || path(y, "durum") != "acik" {
			t.Fatalf("combined filter leaked %v", y)
		}
	}
	wantError(t, get(t, "/api/yollar?durum=karli"), 400)
	wantError(t, get(t, "/api/yollar?tip=beton"), 400)
}

func TestRoadDetailAndNotFound(t *testing.T) {
	r := get(t, "/api/yollar/Y01")
	wantStatus(t, r, 200)
	if path(r.JSON(), "id") != "Y01" {
		t.Fatalf("body = %s", r.Body)
	}
	wantError(t, get(t, "/api/yollar/Y999"), 404)
}

func TestGraph(t *testing.T) {
	g := object(t, getOK(t, "/api/graf"), "graf")
	nodes, edges := list(t, g["dugumler"], "dugumler"), list(t, g["kenarlar"], "kenarlar")
	if len(nodes) != 23 || len(edges) != 30 {
		t.Fatalf("nodes=%d edges=%d", len(nodes), len(edges))
	}
	known := map[string]bool{}
	for _, n := range nodes {
		known[text(path(n, "id"))] = true
	}
	for _, e := range edges {
		if !known[text(path(e, "baslangic"))] || !known[text(path(e, "bitis"))] {
			t.Fatalf("edge with unknown node: %v", e)
		}
	}
}

func TestFlexibleDistrictMatching(t *testing.T) {
	full := getOK(t, "/api/yerlesimler?ilce="+url.QueryEscape("Güroymak"))
	if len(list(t, full, "full")) == 0 {
		t.Fatalf("no Güroymak settlements")
	}
	equalJSONValue(t, getOK(t, "/api/yerlesimler?ilce=guroymak"), full, "ascii folded ilce")
	roads := list(t, getOK(t, "/api/yollar?hava_bolgesi=HIZAN"), "HIZAN")
	if len(roads) == 0 {
		t.Fatalf("hava_bolgesi=HIZAN empty")
	}
	for _, y := range roads {
		if path(y, "hava_bolgesi") != "Hizan" {
			t.Fatalf("got %v", y)
		}
	}
}
