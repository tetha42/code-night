//go:build contract

package contract_test

import (
	"strings"
	"testing"
)

func rawIC(t testing.TB, path, raw string) *response {
	return send(t, "POST", path, withKey(serviceKey), withRaw(raw))
}

func TestInternalRouteValidation(t *testing.T) {
	wantError(t, icPost(t, "/ic/rota", map[string]any{"kaynak": "K99", "arac": "4x4", "saat": 10}), 404)
	wantError(t, icPost(t, "/ic/rota", map[string]any{"kaynak": "K99", "arac": "kamyon", "saat": 99}), 404)
	if id := path(icPostOK(t, "/ic/rota", map[string]any{"kaynak": "k06", "arac": "4X4", "saat": 10}), "kaynak", "id"); id != "K06" {
		t.Fatalf("lower-case source resolved to %v", id)
	}
	rec := map[string]any{"ilce": "Mutki", "kar_cm": 5, "ruzgar_kmh": 0, "sicaklik_c": 0}
	bad := []map[string]any{
		{}, {"arac": "4x4", "saat": 10}, {"kaynak": 5, "arac": "4x4", "saat": 10},
		{"kaynak": "K06", "saat": 10}, {"kaynak": "K06", "arac": "kamyon", "saat": 10},
		{"kaynak": "K06", "arac": "4x4"}, {"kaynak": "K06", "arac": "4x4", "saat": 24},
		{"kaynak": "K06", "arac": "4x4", "saat": "10:30"},
		{"kaynak": "K06", "arac": "4x4", "saat": 10, "hava": "güncel"},
		{"kaynak": "K06", "arac": "4x4", "saat": 10, "hava": map[string]any{}},
		{"kaynak": "K06", "arac": "4x4", "saat": 10, "hava": []any{map[string]any{"ilce": "Mutki"}}},
		{"kaynak": "K06", "arac": "4x4", "saat": 10, "hava": []any{nil}},
		{"kaynak": "K06", "arac": "4x4", "saat": 10, "hava": []any{withExtra(rec, map[string]any{"kar_cm": "5"})}},
		{"kaynak": "K06", "arac": "4x4", "saat": 10, "hava": []any{withExtra(rec, map[string]any{"saat": 30})}},
	}
	for i, b := range bad {
		if r := icPost(t, "/ic/rota", b); r.Status != 400 {
			t.Fatalf("bad body #%d %v: status %d", i, b, r.Status)
		} else {
			wantError(t, r, 400)
		}
	}
	for _, raw := range []string{"", "bozuk", "[]", "null"} {
		wantError(t, rawIC(t, "/ic/rota", raw), 400)
	}
	for _, v := range []string{"__proto__", "constructor", "toString"} {
		wantError(t, icPost(t, "/ic/rota", map[string]any{"kaynak": "K06", "saat": 10, "arac": v}), 400)
	}
}

func TestInternalRiskAndVillageValidation(t *testing.T) {
	for _, b := range []map[string]any{{}, {"saat": -1}, {"saat": "öğlen"}, {"saat": 10, "hava": 7}} {
		wantError(t, icPost(t, "/ic/risk", b), 400)
	}
	for _, b := range []map[string]any{{"saat": 7}, {"arac": "4x4"}, {"arac": "bisiklet", "saat": 7}} {
		wantError(t, icPost(t, "/ic/koyler", b), 400)
	}
}

func TestInternalBodyWeatherValidation(t *testing.T) {
	rec := map[string]any{"ilce": "Mutki", "kar_cm": 10, "ruzgar_kmh": 10, "sicaklik_c": -2}
	for _, bad := range []map[string]any{{"kar_cm": -1}, {"ruzgar_kmh": -5}, {"sicaklik_c": 99}, {"sicaklik_c": -61}} {
		wantError(t, icPost(t, "/ic/risk", map[string]any{"saat": 10, "hava": []any{withExtra(rec, bad)}}), 400)
	}
	other := icPost(t, "/ic/risk", map[string]any{"saat": 10, "hava": []any{withExtra(rec, map[string]any{"saat": 9})}})
	wantStatus(t, other, 200)
	if path(other.JSON(), "hava_kullanildi") != false {
		t.Fatalf("record for another hour must not count")
	}
	if icPostOK(t, "/ic/risk", map[string]any{"saat": 10, "hava": []any{}}) == nil ||
		path(icPostOK(t, "/ic/risk", map[string]any{"saat": 10, "hava": []any{}}), "hava_kullanildi") != false {
		t.Fatalf("empty weather array must report hava_kullanildi=false")
	}
	if path(icPostOK(t, "/ic/risk", map[string]any{"saat": 10, "hava": []any{rec}}), "hava_kullanildi") != true {
		t.Fatalf("matching record must report hava_kullanildi=true")
	}
}

func TestInternalBodyWeatherRecordRules(t *testing.T) {
	k := func(zone string, hour any) map[string]any {
		m := map[string]any{"ilce": zone, "kar_cm": 1, "ruzgar_kmh": 2, "sicaklik_c": 3}
		if hour != nil {
			m["saat"] = hour
		}
		return m
	}
	dup := icPost(t, "/ic/risk", map[string]any{"saat": 10, "hava": []any{k("Mutki", 10), k("mutki", 10)}})
	wantError(t, dup, 400)
	if !strings.Contains(errorMessage(dup), "birden fazla") {
		t.Fatalf("duplicate message = %q", errorMessage(dup))
	}
	many := make([]any, 501)
	for i := range many {
		many[i] = k("Mutki", nil)
	}
	tooMany := icPost(t, "/ic/risk", map[string]any{"saat": 10, "hava": many})
	wantError(t, tooMany, 400)
	if !strings.Contains(errorMessage(tooMany), "en fazla") {
		t.Fatalf("limit message = %q", errorMessage(tooMany))
	}
	withTime := k("Hizan", nil)
	withTime["zaman"] = "2027-01-15T10:00"
	r := icPostOK(t, "/ic/risk", map[string]any{"saat": 10, "hava": []any{k("Guroymak", 10), k("Mutki", 9), withTime}})
	zones := map[string]bool{}
	for _, y := range list(t, path(r, "yollar"), "yollar") {
		if path(y, "hava") != nil {
			zones[text(path(y, "hava_bolgesi"))] = true
		}
	}
	if !zones["Güroymak"] || !zones["Hizan"] || zones["Mutki"] {
		t.Fatalf("weather attached to zones %v, want Güroymak+Hizan only", zones)
	}
}
