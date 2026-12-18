//go:build contract

package contract_test

import (
	"fmt"
	"testing"
)

var routeSamples = []map[string]any{
	{"kaynak": "K06", "arac": "4x4", "saat": 10},
	{"kaynak": "K03", "arac": "4x4", "saat": 7},
	{"kaynak": "K08", "arac": "4x4", "saat": 10},
	{"kaynak": "K12", "arac": "standart", "saat": 12},
}

func withoutReasoning(t testing.TB, v any) map[string]any {
	t.Helper()
	m := map[string]any{}
	for k, val := range object(t, v, "route") {
		if k != "gerekce_verisi" {
			m[k] = val
		}
	}
	return m
}

func withExtra(sample map[string]any, extra map[string]any) map[string]any {
	out := map[string]any{}
	for k, v := range sample {
		out[k] = v
	}
	for k, v := range extra {
		out[k] = v
	}
	return out
}

func TestInternalRouteEqualsPublicRoute(t *testing.T) {
	for _, s := range routeSamples {
		ic := icPostOK(t, "/ic/rota", s)
		public := getOK(t, routeQuery(s["kaynak"].(string), s["arac"].(string), s["saat"]))
		equalJSONValue(t, withoutReasoning(t, ic), object(t, public, "public"), "ic vs api route "+s["kaynak"].(string))
		if path(ic, "gerekce_verisi", "hava_kullanildi") != true || path(ic, "gerekce_verisi", "hava_kaynagi") != "cekirdek" {
			t.Fatalf("gerekce_verisi source = %v", path(ic, "gerekce_verisi"))
		}
	}
}

func TestInternalRouteWithBodyWeatherMatches(t *testing.T) {
	all := path(icGetOK(t, "/ic/hava"), "kayitlar")
	for _, s := range routeSamples {
		hourly := path(icGetOK(t, "/ic/hava?saat="+itoa(s["saat"])), "kayitlar")
		want := withoutReasoning(t, icPostOK(t, "/ic/rota", s))
		for _, set := range []any{hourly, all} {
			r := icPostOK(t, "/ic/rota", withExtra(s, map[string]any{"hava": set}))
			equalJSONValue(t, withoutReasoning(t, r), want, "route with body weather "+s["kaynak"].(string))
			if path(r, "gerekce_verisi", "hava_kaynagi") != "govde" {
				t.Fatalf("hava_kaynagi = %v", path(r, "gerekce_verisi", "hava_kaynagi"))
			}
		}
	}
}

func itoa(v any) string {
	switch x := v.(type) {
	case int:
		return fmt.Sprintf("%02d", x)
	}
	return fmt.Sprint(v)
}

func TestInternalRouteChangedWeatherChangesResult(t *testing.T) {
	custom := []any{map[string]any{"ilce": "Mutki", "kar_cm": 35, "ruzgar_kmh": 10, "sicaklik_c": -2}}
	r := icPostOK(t, "/ic/rota", map[string]any{"kaynak": "K06", "arac": "4x4", "saat": 10, "hava": custom})
	equalJSON(t, []any{path(r, "hedef", "id"), path(r, "maliyet"), path(r, "toplam_km")}, `["MUT",22,17]`, "route")
	y18 := path(r, "gerekce_verisi", "rota_yollari", 0)
	equalJSON(t, []any{path(y18, "id"), path(y18, "skor"), path(y18, "durum")}, `["Y18",3,"riskli"]`, "Y18")
	equalJSON(t, path(y18, "hava"), `{"kar_cm":35,"ruzgar_kmh":10,"sicaklik_c":-2}`, "Y18 hava")
	if num(path(r, "gerekce_verisi", "rota_yollari", 1, "skor")) != 2 {
		t.Fatalf("Y17 score = %v", path(r, "gerekce_verisi", "rota_yollari", 1, "skor"))
	}
	risk := icPostOK(t, "/ic/risk", map[string]any{"saat": 10, "hava": custom})
	for _, y := range list(t, path(risk, "yollar"), "yollar") {
		inZone := path(y, "hava_bolgesi") == "Mutki"
		if inZone != (path(y, "hava") != nil) {
			t.Fatalf("weather attached to wrong zone: %v", y)
		}
	}
	engel := []any{}
	for _, e := range list(t, path(r, "gerekce_verisi", "engeller"), "engeller") {
		engel = append(engel, []any{path(e, "id"), path(e, "neden"), path(e, "kullanilabilir")})
	}
	equalJSON(t, engel, `[["Y18","ideal_rotada",true]]`, "engeller")
}

func TestInternalRouteNullWeatherMeansNoWeatherEffect(t *testing.T) {
	r := icPostOK(t, "/ic/rota", map[string]any{"kaynak": "K06", "arac": "4x4", "saat": 10, "hava": nil})
	equalJSON(t, []any{path(r, "hedef", "id"), path(r, "maliyet")}, `["MUT",17]`, "route")
	equalJSON(t, []any{path(r, "gerekce_verisi", "hava_kullanildi"), path(r, "gerekce_verisi", "hava_kaynagi")}, `[false,"yok"]`, "source")
	for _, y := range list(t, path(r, "gerekce_verisi", "rota_yollari"), "rota_yollari") {
		if path(y, "hava") != nil {
			t.Fatalf("hava should be null: %v", y)
		}
		b := path(y, "bilesenler")
		if num(path(b, "kar"))+num(path(b, "ruzgar"))+num(path(b, "buzlanma"))+num(path(b, "camur")) != 0 {
			t.Fatalf("weather components must be 0: %v", b)
		}
		if num(path(y, "skor")) != num(path(b, "tip"))+num(path(b, "rakim"))+num(path(b, "gece")) {
			t.Fatalf("score != tip+rakim+gece: %v", y)
		}
	}
	with := icPostOK(t, "/ic/rota", map[string]any{"kaynak": "K06", "arac": "4x4", "saat": 3})
	without := icPostOK(t, "/ic/rota", map[string]any{"kaynak": "K06", "arac": "4x4", "saat": 3, "hava": nil})
	if path(with, "ulasilabilir") != false || path(without, "ulasilabilir") != true {
		t.Fatalf("K06@03 reachable with=%v without=%v", path(with, "ulasilabilir"), path(without, "ulasilabilir"))
	}
}

func TestInternalRationaleData(t *testing.T) {
	r := icPostOK(t, "/ic/rota", map[string]any{"kaynak": "K08", "arac": "4x4", "saat": 10})
	g := path(r, "gerekce_verisi")
	equalJSON(t, path(r, "yollar"), `["Y19","Y18","Y17"]`, "yollar")
	wantStrings(t, field(t, list(t, path(g, "rota_yollari"), "rota_yollari"), "id"), []string{"Y19", "Y18", "Y17"}, "rota_yollari ids")
	hasKeys(t, path(g, "rota_yollari", 0), "rota_yollari[0]", "id", "baslangic_ad", "bitis_ad", "uzunluk_km", "tip",
		"en_yuksek_rakim_m", "hava_bolgesi", "hava", "skor", "bilesenler", "gerekceler", "hesaplanan_durum", "manuel_durum", "durum")
	equalJSON(t, []any{path(g, "ideal", "hedef"), path(g, "ideal", "yollar")}, `[{"id":"MUT","ad":"Mutki"},["Y20"]]`, "ideal")
	engeller := list(t, path(g, "engeller"), "engeller")
	if len(engeller) != 1 {
		t.Fatalf("engeller = %d", len(engeller))
	}
	e := engeller[0]
	equalJSON(t, []any{path(e, "id"), path(e, "durum"), path(e, "neden"), path(e, "kullanilabilir")}, `["Y20","riskli","ideal_rotada",true]`, "engel")
	if s := num(path(e, "skor")); s < 3 || s > 4 {
		t.Fatalf("Y20 score = %v", s)
	}

	easy := path(icPostOK(t, "/ic/rota", map[string]any{"kaynak": "K06", "arac": "4x4", "saat": 10}), "gerekce_verisi")
	equalJSON(t, path(easy, "ideal", "yollar"), `["Y18","Y17"]`, "ideal K06")
	equalJSON(t, path(easy, "engeller"), `[]`, "engeller K06")
}

func TestInternalRationaleUnreachable(t *testing.T) {
	r := icPostOK(t, "/ic/rota", map[string]any{"kaynak": "K03", "arac": "ambulans", "saat": "07:00"})
	equalJSON(t, []any{path(r, "ulasilabilir"), path(r, "sonuc"), path(r, "hedef"), path(r, "maliyet"), path(r, "arac")},
		`[false,"ULAŞILAMAZ",null,null,"4x4"]`, "verdict")
	wantStrings(t, field(t, list(t, path(r, "engelleyen_yollar"), "e"), "id"), []string{"Y09", "Y10", "Y12"}, "engelleyen")
	g := path(r, "gerekce_verisi")
	equalJSON(t, path(g, "rota_yollari"), `[]`, "rota_yollari")
	if len(list(t, path(path(g, "ideal"), "yollar"), "ideal yollar")) == 0 {
		t.Fatalf("ideal route empty")
	}
	border, ideal, seen := []any{}, []string{}, map[string]bool{}
	for _, e := range list(t, path(g, "engeller"), "engeller") {
		id := text(path(e, "id"))
		if seen[id] {
			t.Fatalf("duplicate blocker %s", id)
		}
		seen[id] = true
		switch path(e, "neden") {
		case "sinirda":
			border = append(border, []any{id, path(e, "durum"), path(e, "kullanilabilir")})
			if num(path(e, "skor")) < 5 && path(e, "manuel_durum") != "kapali" {
				t.Fatalf("border blocker %s is not really closed", id)
			}
		case "ideal_rotada":
			ideal = append(ideal, id)
		}
	}
	equalJSON(t, border, `[["Y09","kapali",false],["Y10","kapali",false],["Y12","kapali",false]]`, "border blockers")
	wantStrings(t, ideal, []string{"Y08"}, "ideal_rotada blockers")
}

func TestInternalRisk(t *testing.T) {
	r := icPostOK(t, "/ic/risk", map[string]any{"saat": "03:00"})
	equalJSON(t, []any{path(r, "saat"), path(r, "saat_metni"), path(r, "zaman"), path(r, "hava_kullanildi")},
		`[3,"03:00","2027-01-15T03:00",true]`, "header")
	if len(list(t, path(r, "yollar"), "yollar")) != 30 {
		t.Fatalf("roads != 30")
	}
	equalJSON(t, path(r, "sayilar"), `{"acik":6,"riskli":9,"kapali":15}`, "sayilar")
	equalJSONValue(t, path(r, "yollar"), path(getOK(t, "/api/risk?saat=03"), "yollar"), "ic risk == api risk")
	none := icPostOK(t, "/ic/risk", map[string]any{"saat": 3, "hava": nil})
	if path(none, "hava_kullanildi") != false || num(path(none, "sayilar", "kapali")) >= 15 {
		t.Fatalf("no-weather risk = %v", path(none, "sayilar"))
	}
}

func TestInternalVillages(t *testing.T) {
	for _, c := range []struct {
		vehicle string
		hour    int
	}{{"standart", 7}, {"4x4", 3}, {"4x4", 10}} {
		k := icPostOK(t, "/ic/koyler", map[string]any{"arac": c.vehicle, "saat": c.hour})
		m2 := getOK(t, "/api/rota/koyler?arac="+c.vehicle+"&saat="+itoa(c.hour))
		villages := list(t, path(k, "koyler"), "koyler")
		if len(villages) != 16 || path(k, "hava_kullanildi") != true || path(k, "arac") != c.vehicle {
			t.Fatalf("/ic/koyler header = %v", k)
		}
		equalJSON(t, path(k, "ozet"), `{"toplam":16,"ulasilamayan":`+itoaF(path(m2, "ozet", "ulasilamaz"))+`,"ulasilamayan_nufus":`+itoaF(path(m2, "ozet", "ulasilamayan_nufus"))+`}`, "ozet")
		for _, v := range villages {
			for _, old := range list(t, path(m2, "koyler"), "m2") {
				if path(old, "koy", "id") != path(v, "id") {
					continue
				}
				equalJSON(t, []any{path(v, "ulasilabilir"), path(v, "hedef", "id"), path(v, "maliyet"), path(v, "yollar")},
					jsonOf([]any{path(old, "ulasilabilir"), path(old, "hedef", "id"), path(old, "maliyet"), path(old, "yollar")}), "village "+text(path(v, "id")))
			}
		}
	}
	k := icPostOK(t, "/ic/koyler", map[string]any{"arac": "standart", "saat": 7})
	keys := []string{}
	for key := range object(t, path(k, "koyler", 0), "koy") {
		keys = append(keys, key)
	}
	sortStrings(keys)
	wantStrings(t, keys, []string{"ad", "hedef", "id", "ilce", "maliyet", "nufus", "ulasilabilir", "yollar"}, "koy keys")
}
