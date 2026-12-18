//go:build contract

package contract_test

import (
	"fmt"
	"strings"
	"testing"
)

func routeQuery(source, vehicle string, hour any) string {
	return fmt.Sprintf("/api/rota?kaynak=%s&arac=%s&saat=%v", source, vehicle, hour)
}

func TestRouteOfficialExamples(t *testing.T) {
	cases := []struct {
		source, vehicle, hour, target string
		cost                          float64
		roads                         string
	}{
		{"K06", "4x4", "07:00", "MUT", 17, `["Y18","Y17"]`},
		{"K09", "standart", "07:00", "TAT", 9, `["Y21"]`},
	}
	for _, c := range cases {
		t.Run(c.source, func(t *testing.T) {
			r := getOK(t, routeQuery(c.source, c.vehicle, c.hour))
			if path(r, "ulasilabilir") != true || path(r, "hedef", "id") != c.target || path(r, "sonuc") != c.target ||
				num(path(r, "maliyet")) != c.cost {
				t.Fatalf("route = %v", r)
			}
			equalJSON(t, path(r, "yollar"), c.roads, "yollar")
		})
	}
}

func TestRouteStepsStopsAndOtherHospitals(t *testing.T) {
	r := getOK(t, routeQuery("K06", "4x4", "07"))
	equalJSON(t, []any{path(r, "arac"), path(r, "saat"), path(r, "toplam_km")}, `["4x4",7,17]`, "header")
	if path(r, "kaynak", "id") != "K06" || path(r, "kaynak", "tur") != "koy" {
		t.Fatalf("kaynak = %v", path(r, "kaynak"))
	}
	steps := list(t, path(r, "adimlar"), "adimlar")
	got := []any{}
	for _, s := range steps {
		got = append(got, []any{path(s, "yol"), path(s, "durum"), path(s, "maliyet")})
	}
	equalJSON(t, got, `[["Y18","acik",10],["Y17","acik",7]]`, "adimlar")
	stops := field(t, list(t, path(r, "duraklar"), "duraklar"), "id")
	wantStrings(t, stops, []string{"K06", text(path(steps[0], "nereye")), "MUT"}, "duraklar")
	for _, h := range list(t, path(r, "diger_hastaneler"), "diger_hastaneler") {
		if num(path(h, "maliyet")) < num(path(r, "maliyet")) {
			t.Fatalf("other hospital cheaper than chosen: %v", h)
		}
	}
}

func TestRouteRiskyRoadCostsMoreFor4x4(t *testing.T) {
	four := getOK(t, routeQuery("K12", "4x4", 12))
	equalJSON(t, []any{path(four, "sonuc"), path(four, "maliyet"), path(four, "toplam_km"), path(four, "yollar")},
		`["ADC",22.5,15,["Y27"]]`, "4x4 K12")
	if num(path(four, "adimlar", 0, "carpan")) != 1.5 {
		t.Fatalf("carpan = %v", path(four, "adimlar", 0, "carpan"))
	}
	std := getOK(t, routeQuery("K12", "standart", 12))
	equalJSON(t, []any{path(std, "ulasilabilir"), path(std, "sonuc"), path(std, "hedef"), path(std, "maliyet")},
		`[false,"ULAŞILAMAZ",null,null]`, "standard K12")
	blockers := []string{}
	for _, y := range list(t, path(std, "engelleyen_yollar"), "engelleyen") {
		blockers = append(blockers, fmt.Sprintf("%v:%v", path(y, "id"), path(y, "durum")))
	}
	wantStrings(t, blockers, []string{"Y26:riskli", "Y27:riskli"}, "engelleyen_yollar")
}

func TestRouteUnreachableIs200(t *testing.T) {
	r := get(t, routeQuery("K03", "ambulans", "07"))
	wantStatus(t, r, 200)
	b := r.JSON()
	if path(b, "arac") != "4x4" || path(b, "sonuc") != "ULAŞILAMAZ" {
		t.Fatalf("body = %s", r.Body)
	}
	equalJSON(t, path(b, "yollar"), `[]`, "yollar")
	wantStrings(t, field(t, list(t, path(b, "engelleyen_yollar"), "e"), "id"), []string{"Y09", "Y10", "Y12"}, "engelleyen")
	if !strings.Contains(text(path(b, "mesaj")), "hiçbir hastaneye ulaşamıyor") {
		t.Fatalf("mesaj = %v", path(b, "mesaj"))
	}
}

func TestRouteSourceIsHospitalAndCaseInsensitive(t *testing.T) {
	r := getOK(t, routeQuery("HIZ", "standart", 3))
	equalJSON(t, []any{path(r, "sonuc"), path(r, "maliyet"), path(r, "yollar"), path(r, "adimlar")}, `["HIZ",0,[],[]]`, "HIZ")
	if c := num(path(getOK(t, routeQuery("k06", "4X4", "07:00")), "maliyet")); c != 17 {
		t.Fatalf("k06/4X4 cost = %v", c)
	}
}

func TestRouteErrors(t *testing.T) {
	wantError(t, get(t, "/api/rota?arac=4x4&saat=07"), 400)
	wantError(t, get(t, "/api/rota?kaynak=K99&arac=kamyon&saat=99"), 404)
	wantError(t, get(t, "/api/rota?kaynak=K06&saat=07"), 400)
	wantError(t, get(t, "/api/rota?kaynak=K06&arac=kamyon&saat=07"), 400)
	wantError(t, get(t, "/api/rota?kaynak=K06&arac=4x4"), 400)
	wantError(t, get(t, "/api/rota?kaynak=K06&arac=4x4&saat=7:30"), 400)
	for _, v := range []string{"__proto__", "constructor", "toString"} {
		wantError(t, get(t, "/api/rota?kaynak=K06&saat=10&arac="+v), 400)
	}
}

func TestRouteVillages(t *testing.T) {
	morning := getOK(t, "/api/rota/koyler?arac=4x4&saat=07")
	villages := list(t, path(morning, "koyler"), "koyler")
	if len(villages) != 16 {
		t.Fatalf("villages = %d", len(villages))
	}
	cut := []string{}
	for _, k := range villages {
		if path(k, "ulasilabilir") == false {
			cut = append(cut, text(path(k, "koy", "id")))
		}
	}
	wantStrings(t, cut, []string{"K03", "K04", "K12"}, "unreachable")
	equalJSON(t, path(morning, "ozet"), `{"koy_sayisi":16,"ulasilabilir":13,"ulasilamaz":3,"ulasilamayan_nufus":425}`, "ozet")
	for _, k := range villages {
		if path(k, "koy", "id") == "K06" {
			equalJSON(t, []any{path(k, "sonuc"), path(k, "maliyet"), path(k, "yollar")}, `["MUT",17,["Y18","Y17"]]`, "K06")
		}
	}
	if n := num(path(getOK(t, "/api/rota/koyler?arac=4x4&saat=12"), "ozet", "ulasilamaz")); n != 0 {
		t.Fatalf("noon unreachable = %v", n)
	}
	wantError(t, get(t, "/api/rota/koyler?saat=07"), 400)
}

func TestS4DecisionAcceptanceQueries(t *testing.T) {
	cases := []struct {
		source string
		hour   int
		target any
		cost   any
		roads  string
		night  bool
	}{
		{"K15", 5, nil, nil, `[]`, true},
		{"K15", 6, "GUR", 19.5, `["Y29","Y28"]`, false},
		{"K10", 1, "AHL", 30.0, `["Y24","Y23"]`, true},
		{"K12", 23, "ADC", 25.0, `["Y26","Y25"]`, true},
	}
	for _, c := range cases {
		t.Run(fmt.Sprintf("%s@%d", c.source, c.hour), func(t *testing.T) {
			r := getOK(t, routeQuery(c.source, "ambulans", c.hour))
			wantResult := "ULAŞILAMAZ"
			if c.target != nil {
				wantResult = c.target.(string)
			}
			if path(r, "sonuc") != wantResult || path(r, "hedef", "id") != c.target || path(r, "maliyet") != c.cost {
				t.Fatalf("route = %v", r)
			}
			equalJSON(t, path(r, "yollar"), c.roads, "yollar")
			ic := icPostOK(t, "/ic/rota", map[string]any{"kaynak": c.source, "arac": "4x4", "saat": c.hour})
			if path(ic, "sonuc") != path(r, "sonuc") || path(ic, "maliyet") != path(r, "maliyet") {
				t.Fatalf("/ic/rota disagrees with /api/rota")
			}
			equalJSONValue(t, path(ic, "yollar"), path(r, "yollar"), "ic yollar")
			night := false
			g := path(ic, "gerekce_verisi")
			for _, set := range []string{"rota_yollari", "engeller"} {
				for _, y := range list(t, path(g, set), set) {
					for _, reason := range list(t, path(y, "gerekceler"), "gerekceler") {
						if strings.HasPrefix(text(reason), "gece 22:00–06:00") {
							night = true
						}
					}
				}
			}
			if night != c.night {
				t.Fatalf("night reason present = %v, want %v", night, c.night)
			}
		})
	}
}
