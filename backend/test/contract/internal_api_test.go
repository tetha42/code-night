//go:build contract

package contract_test

import (
	"fmt"
	"sort"
	"strings"
	"testing"
)

func TestInternalKeyRequired(t *testing.T) {
	keys := []string{"", "yanlis", serviceKey + "x", serviceKey[:len(serviceKey)-1]}
	for _, key := range keys {
		opts := []requestOption{withKey(key)}
		wantError(t, get(t, "/ic/yollar", opts...), 401)
		wantError(t, post(t, "/ic/rota", map[string]any{"kaynak": "K06", "arac": "4x4", "saat": 10}, opts...), 401)
		wantError(t, get(t, "/ic/olmayan-uc", opts...), 401)
		wantError(t, get(t, "/ic/rota", opts...), 401)
	}
	wantError(t, get(t, "/ic/yollar"), 401) // header absent
	body := get(t, "/ic/hava?saat=10")
	if strings.Contains(body.Text(), "kar_cm") {
		t.Fatalf("unauthenticated /ic/hava leaks weather data")
	}
}

func TestInternalKeyAccepted(t *testing.T) {
	wantStatus(t, icGet(t, "/ic/yollar"), 200)
	wantError(t, icGet(t, "/ic/olmayan-uc"), 404)
	wantError(t, icGet(t, "/ic/rota"), 405)
	pre := send(t, "OPTIONS", "/ic/rota")
	wantStatus(t, pre, 204)
	wantStatus(t, get(t, "/api/yollar"), 200) // public endpoints need no key
}

func TestInternalSettlementsAndRoads(t *testing.T) {
	sets := list(t, icGetOK(t, "/ic/yerlesimler"), "yerlesimler")
	if len(sets) != 23 {
		t.Fatalf("/ic/yerlesimler = %d", len(sets))
	}
	keys := []string{}
	for k := range object(t, sets[0], "yerlesim") {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	wantStrings(t, keys, []string{"ad", "hastane", "id", "ilce", "tur"}, "yerlesim keys")
	for _, s := range sets {
		if path(s, "id") == "K06" {
			equalJSON(t, s, `{"id":"K06","ad":"Taşlıyamaç","ilce":"Mutki","tur":"koy","hastane":false}`, "K06")
		}
	}
	roads := list(t, icGetOK(t, "/ic/yollar"), "yollar")
	if len(roads) != 30 {
		t.Fatalf("/ic/yollar = %d", len(roads))
	}
	hasKeys(t, roads[0], "ic yol", "id", "baslangic", "bitis", "baslangic_ad", "bitis_ad", "uzunluk_km", "tip",
		"en_yuksek_rakim_m", "hava_bolgesi", "durum")
}

func icGetOK(t testing.TB, path string) any {
	t.Helper()
	r := icGet(t, path)
	wantStatus(t, r, 200)
	return r.JSON()
}

func TestInternalWeather(t *testing.T) {
	h := icGetOK(t, "/ic/hava?saat=10")
	equalJSON(t, []any{path(h, "saat"), path(h, "saat_metni"), path(h, "zaman")}, `[10,"10:00","2027-01-15T10:00"]`, "header")
	recs := list(t, path(h, "kayitlar"), "kayitlar")
	if len(recs) != 7 {
		t.Fatalf("kayitlar = %d", len(recs))
	}
	for _, r := range recs {
		if num(path(r, "saat")) != 10 {
			t.Fatalf("wrong hour in %v", r)
		}
	}
	if n := len(list(t, path(icGetOK(t, "/ic/hava"), "kayitlar"), "all")); n != 168 {
		t.Fatalf("all weather = %d", n)
	}
	wantError(t, icGet(t, "/ic/hava?saat=24"), 400)
}

func setWeatherFault(t *testing.T, on bool) {
	t.Helper()
	r := icPost(t, "/ic/ariza", map[string]any{"hava": on})
	wantStatus(t, r, 200)
	equalJSON(t, r.JSON(), fmt.Sprintf(`{"hava":%v}`, on), "fault flag")
}

func TestInternalWeatherFault(t *testing.T) {
	equalJSON(t, icGetOK(t, "/ic/ariza"), `{"hava":false}`, "initial flag")
	records := path(icGetOK(t, "/ic/hava?saat=10"), "kayitlar")
	t.Cleanup(func() { post(t, "/api/ajan/ariza", map[string]any{"hava": false}) })
	setWeatherFault(t, true)
	r := icGet(t, "/ic/hava?saat=10")
	wantError(t, r, 503)
	if errorMessage(r) != "Hava verisi alınamıyor." {
		t.Fatalf("message = %q", errorMessage(r))
	}
	wantError(t, icPost(t, "/ic/rota", map[string]any{"kaynak": "K06", "arac": "4x4", "saat": 10}), 503)
	wantError(t, icPost(t, "/ic/risk", map[string]any{"saat": 10}), 503)
	route := icPostOK(t, "/ic/rota", map[string]any{"kaynak": "K06", "arac": "4x4", "saat": 10, "hava": records})
	if path(route, "hedef", "id") != "MUT" || path(route, "gerekce_verisi", "hava_kaynagi") != "govde" {
		t.Fatalf("route with body weather = %v", route)
	}
	equalJSON(t, getOK(t, "/api/ajan/ariza"), `{"hava":true}`, "public flag")
	if path(getOK(t, "/health"), "hava_arizasi") != true {
		t.Fatalf("/health must report hava_arizasi")
	}
	back := post(t, "/api/ajan/ariza", map[string]any{"hava": false})
	wantStatus(t, back, 200)
	equalJSON(t, back.JSON(), `{"hava":false}`, "restored flag")
	wantStatus(t, icGet(t, "/ic/hava?saat=10"), 200)
}

func TestWeatherFaultToggleNeedsJSONContentType(t *testing.T) {
	r := send(t, "POST", "/api/ajan/ariza", withHeader("Content-Type", "text/plain"), withRaw0(`{"hava":true}`))
	wantError(t, r, 415)
	equalJSON(t, path(getOK(t, "/api/ajan/ariza"), "hava"), `false`, "flag untouched")
}

func withRaw0(body string) requestOption {
	return func(s *requestSpec) {
		withRaw(body)(s)
		s.headers["Content-Type"] = "text/plain"
	}
}

func TestInternalFaultRejectsBadBodies(t *testing.T) {
	for _, b := range []any{map[string]any{}, map[string]any{"hava": "evet"}, map[string]any{"hava": 1}} {
		wantError(t, icPost(t, "/ic/ariza", b), 400)
	}
	for _, raw := range []string{"[]", "bozuk"} {
		wantError(t, send(t, "POST", "/ic/ariza", withKey(serviceKey), withRaw(raw)), 400)
	}
	equalJSON(t, icGetOK(t, "/ic/ariza"), `{"hava":false}`, "flag untouched")
}
