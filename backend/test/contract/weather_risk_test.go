//go:build contract

package contract_test

import (
	"net/url"
	"strconv"
	"testing"
)

const hizan05 = `{"ilce":"Hizan","zaman":"2027-01-15T05:00","saat":5,"kar_cm":42,"ruzgar_kmh":50,"sicaklik_c":-12}`

func TestWeatherFilters(t *testing.T) {
	if n := len(list(t, getOK(t, "/api/hava"), "hava")); n != 168 {
		t.Fatalf("hava = %d, want 168", n)
	}
	hours := []string{}
	for _, h := range list(t, getOK(t, "/api/hava?ilce=Hizan"), "hizan") {
		hours = append(hours, strconv.Itoa(int(num(path(h, "saat")))))
	}
	want := []string{}
	for i := 0; i < 24; i++ {
		want = append(want, strconv.Itoa(i))
	}
	wantStrings(t, hours, want, "Hizan hours")
	if n := len(list(t, getOK(t, "/api/hava?saat=05"), "saat")); n != 7 {
		t.Fatalf("saat=05 returned %d, want 7", n)
	}
	equalJSON(t, getOK(t, "/api/hava?ilce=Hizan&saat=05"), "["+hizan05+"]", "Hizan 05")
}

func TestWeatherAliasPath(t *testing.T) {
	r := get(t, "/hava?ilce=Hizan&saat=05")
	wantStatus(t, r, 200)
	equalJSON(t, r.JSON(), "["+hizan05+"]", "/hava")
	slash := get(t, "/hava/")
	wantStatus(t, slash, 200)
	if n := len(list(t, slash.JSON(), "/hava/")); n != 168 {
		t.Fatalf("/hava/ = %d records", n)
	}
}

func TestWeatherFlexibleSpelling(t *testing.T) {
	for _, s := range []string{"5", "05", "05:00", "2027-01-15T05:00"} {
		equalJSON(t, getOK(t, "/api/hava?ilce=Hizan&saat="+url.QueryEscape(s)), "["+hizan05+"]", "saat="+s)
	}
	for _, i := range []string{"hizan", "HİZAN", "HIZAN"} {
		equalJSON(t, getOK(t, "/api/hava?saat=5&ilce="+url.QueryEscape(i)), "["+hizan05+"]", "ilce="+i)
	}
	for _, i := range []string{"Güroymak", "guroymak", "GUROYMAK"} {
		l := list(t, getOK(t, "/api/hava?ilce="+url.QueryEscape(i)), i)
		if len(l) != 24 {
			t.Fatalf("%s: %d records, want 24", i, len(l))
		}
		for _, h := range l {
			if path(h, "ilce") != "Güroymak" {
				t.Fatalf("%s returned %v", i, h)
			}
		}
	}
}

func TestWeatherErrors(t *testing.T) {
	wantError(t, get(t, "/api/hava?ilce=Van"), 404)
	wantError(t, get(t, "/api/hava?ilce=Van&saat=99"), 404)
	for _, s := range []string{"24", "05:30", "abc", "-1"} {
		wantError(t, get(t, "/api/hava?saat="+s), 400)
	}
	wantError(t, get(t, "/hava?saat=24"), 400)
}

func roadByID(t testing.TB, roads any, id string) any {
	t.Helper()
	for _, r := range list(t, roads, "yollar") {
		if path(r, "id") == id {
			return r
		}
	}
	t.Fatalf("road %s not in answer", id)
	return nil
}

func TestRiskOfficialExamples(t *testing.T) {
	// {road, hour, M2 score, M2 status, S4 score, S4 status}
	cases := []struct {
		road, hour string
		m2         float64
		score      float64
		status     string
	}{
		{"Y01", "07:00", 2, 2, "acik"},
		{"Y09", "12:00", 3, 3, "riskli"},
		{"Y14", "07:00", 3, 3, "riskli"},
		{"Y26", "01:00", 4, 5, "kapali"}, // S4 night rule +1
		{"Y29", "03:00", 6, 7, "kapali"},
	}
	for _, c := range cases {
		t.Run(c.road+"@"+c.hour, func(t *testing.T) {
			r := roadByID(t, path(getOK(t, "/api/risk?saat="+c.hour), "yollar"), c.road)
			parts := num(path(r, "skor")) - num(path(r, "bilesenler", "gece")) - num(path(r, "bilesenler", "camur"))
			if parts != c.m2 {
				t.Fatalf("M2 part = %v, want %v", parts, c.m2)
			}
			if num(path(r, "skor")) != c.score || path(r, "durum") != c.status {
				t.Fatalf("got %v/%v, want %v/%s", path(r, "skor"), path(r, "durum"), c.score, c.status)
			}
			single := getOK(t, "/api/yollar/"+c.road+"/risk?saat="+url.QueryEscape(c.hour))
			if num(path(single, "skor")) != c.score || path(single, "durum") != c.status || path(single, "saat_metni") != c.hour {
				t.Fatalf("single risk = %v", single)
			}
		})
	}
}

func TestRiskAllRoadsAtThree(t *testing.T) {
	r := getOK(t, "/api/risk?saat=03")
	equalJSON(t, []any{path(r, "saat"), path(r, "saat_metni"), path(r, "zaman")}, `[3,"03:00","2027-01-15T03:00"]`, "header")
	if len(list(t, path(r, "yollar"), "yollar")) != 30 {
		t.Fatalf("roads != 30")
	}
	equalJSON(t, path(r, "ozet"), `{"acik":6,"riskli":9,"kapali":15}`, "ozet")
	y29 := roadByID(t, path(r, "yollar"), "Y29")
	equalJSON(t, path(y29, "hava"), `{"kar_cm":36,"ruzgar_kmh":48,"sicaklik_c":-11}`, "Y29 hava")
	equalJSON(t, path(y29, "bilesenler"), `{"tip":1,"kar":2,"ruzgar":1,"rakim":1,"buzlanma":1,"gece":1,"camur":0}`, "Y29 bilesenler")
	equalJSON(t, []any{path(y29, "skor"), path(y29, "hesaplanan_durum"), path(y29, "manuel_durum"), path(y29, "durum")},
		`[7,"kapali","acik","kapali"]`, "Y29 verdict")
	hasKeys(t, y29, "Y29", "id", "baslangic", "bitis", "tip", "uzunluk_km", "hava_bolgesi", "skor",
		"bilesenler", "gerekceler", "hesaplanan_durum", "manuel_durum", "durum")
}

func TestRiskManualRules(t *testing.T) {
	r := getOK(t, "/api/risk?saat=7")
	verdict := func(id string) any {
		y := roadByID(t, path(r, "yollar"), id)
		return []any{path(y, "manuel_durum"), path(y, "hesaplanan_durum"), path(y, "durum")}
	}
	equalJSON(t, verdict("Y12"), `["kapali","riskli","kapali"]`, "Y12")
	equalJSON(t, verdict("Y16"), `["riskli","riskli","riskli"]`, "Y16")
	equalJSON(t, verdict("Y27"), `["riskli","kapali","kapali"]`, "Y27")
	if k := num(path(getOK(t, "/api/risk?saat=12"), "ozet", "kapali")); k != 2 {
		t.Fatalf("closed at noon = %v, want 2", k)
	}
}

func TestRiskErrors(t *testing.T) {
	wantError(t, get(t, "/api/risk"), 400)
	wantError(t, get(t, "/api/risk?saat=25"), 400)
	wantError(t, get(t, "/api/yollar/Y99/risk?saat=xx"), 404)
	wantError(t, get(t, "/api/yollar/Y01/risk"), 400)
}

func TestRiskRules(t *testing.T) {
	k := getOK(t, "/api/risk/kurallar")
	equalJSON(t, path(k, "puanlar", "tip"), `{"asfalt":0,"stabilize":1,"toprak":2}`, "tip points")
	if num(path(k, "puanlar", "rakim_m", "en_az")) != 1800 {
		t.Fatalf("rakim_m.en_az = %v", path(k, "puanlar", "rakim_m", "en_az"))
	}
	if path(k, "durum", "riskli") != "3–4 puan" {
		t.Fatalf("durum.riskli = %v", path(k, "durum", "riskli"))
	}
}

func TestS4DecisionRisk(t *testing.T) {
	y := getOK(t, "/api/yollar/Y22/risk?saat=12")
	equalJSON(t, []any{path(y, "skor"), path(y, "durum"), path(y, "bilesenler")},
		`[5,"kapali",{"tip":2,"kar":1,"ruzgar":0,"rakim":1,"buzlanma":0,"gece":0,"camur":1}]`, "Y22 12:00")
	reasons := list(t, path(y, "gerekceler"), "gerekceler")
	if got := text(reasons[len(reasons)-1]); got != "çamur 3 °C (toprak yol) +1" {
		t.Fatalf("last reason = %q", got)
	}
}
