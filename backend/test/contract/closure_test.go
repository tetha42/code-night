//go:build contract

package contract_test

import (
	"strings"
	"testing"
)

const s1List = `{"kaynak":"Bitlis Valiliği AKOM — Fırtına Uyarısı No: 2027/03","kapatilan_yollar":["Y08","Y11","Y14","Y19","Y20","Y22","Y27"],"yayin_zamani":"2027-01-15T21:30","not":"Listelenen yollar bir sonraki duyuruya kadar KAPALI'dır."}`

var (
	s1Roads    = []string{"Y08", "Y11", "Y14", "Y19", "Y20", "Y22", "Y27"}
	s1Isolated = []string{"K03", "K04", "K05", "K08"}
)

func isolatedIDs(t testing.TB, v any) []string {
	return field(t, list(t, path(v, "koyler"), "koyler"), "id")
}

func TestIsolatedVillagesFromSeed(t *testing.T) {
	c := getOK(t, "/api/analiz/izole-koyler")
	if path(c, "esas") != "kayitli_durum" || num(path(c, "koy_sayisi")) != 0 || num(path(c, "toplam_nufus")) != 0 {
		t.Fatalf("seed analysis = %v", c)
	}
	equalJSON(t, path(c, "koyler"), `[]`, "koyler")
}

func TestIsolatedVillagesSimulation(t *testing.T) {
	before := historyCount(t)
	c := getOK(t, "/api/analiz/izole-koyler?kapat=Y14,Y15")
	if path(c, "yazildi") != false {
		t.Fatalf("yazildi = %v", path(c, "yazildi"))
	}
	wantStrings(t, isolatedIDs(t, c), []string{"K02", "K16"}, "koyler")
	if num(path(c, "toplam_nufus")) != 400 {
		t.Fatalf("toplam_nufus = %v", path(c, "toplam_nufus"))
	}
	equalJSON(t, path(c, "yeni_izole"), `["K02","K16"]`, "yeni_izole")
	equalJSON(t, path(c, "gruplar"), `[{"koyler":["K02","K16"],"nufus":400,"sinir_yollari":["Y12","Y14","Y15"]}]`, "gruplar")
	if roadState(t, "Y14") != "acik" || historyCount(t) != before {
		t.Fatalf("simulation must not write")
	}
	lower := getOK(t, "/api/analiz/izole-koyler?kapat=y14")
	equalJSON(t, path(lower, "kapat"), `["Y14"]`, "kapat")
	if num(path(lower, "koy_sayisi")) != 0 {
		t.Fatalf("closing Y14 alone must isolate nobody (riskli Y16 is passable)")
	}
	s1 := getOK(t, "/api/analiz/izole-koyler?kapat="+strings.Join(s1Roads, ","))
	wantStrings(t, isolatedIDs(t, s1), s1Isolated, "S1 simulation")
	if num(path(s1, "toplam_nufus")) != 915 {
		t.Fatalf("S1 simulation population = %v", path(s1, "toplam_nufus"))
	}
}

func TestIsolatedVillagesValidation(t *testing.T) {
	wantError(t, get(t, "/api/analiz/izole-koyler?kapat=Y14,Y99"), 400)
	wantError(t, get(t, "/api/analiz/izole-koyler?ac=YXX"), 400)
	wantError(t, get(t, "/api/analiz/izole-koyler?kapat=Y14&ac=Y14"), 400)
}

func TestClosureImportRejectsAndChangesNothing(t *testing.T) {
	restoreAllRoads(t)
	before, roads := historyCount(t), roadSnapshot(t)
	const p = "/api/kapatma/ice-aktar"
	unknown := post(t, p, map[string]any{"kaynak": "x", "kapatilan_yollar": append(append([]string{}, s1Roads...), "Y99", "Z1")})
	wantError(t, unknown, 400)
	equalJSON(t, path(unknown.JSON(), "hata", "ayrintilar", "bilinmeyen_yollar"), `["Y99","Z1"]`, "bilinmeyen_yollar")
	wantError(t, post(t, p, map[string]any{"kapatilan_yollar": []string{}}), 400)
	wantError(t, send(t, "POST", p, withRaw("{bozuk")), 400)
	wantError(t, send(t, "POST", p, withRaw("")), 400)
	wantError(t, send(t, "POST", p, withRaw(strings.Replace(s1List, `"kaynak"`, `"kim":"  ","kaynak"`, 1))), 400)
	wantError(t, send(t, "POST", p, withRaw(strings.Replace(s1List, `"kaynak"`, `"gerekce":5,"kaynak"`, 1))), 400)
	if historyCount(t) != before || roadSnapshot(t) != roads {
		t.Fatalf("rejected import changed state")
	}
}

func roadSnapshot(t testing.TB) string {
	var sb strings.Builder
	for _, r := range list(t, getOK(t, "/api/yollar"), "yollar") {
		sb.WriteString(text(path(r, "id")) + ":" + text(path(r, "durum")) + ",")
	}
	return sb.String()
}

func TestClosureImportOfficialList(t *testing.T) {
	restoreAllRoads(t)
	before := historyCount(t)
	if roadState(t, "Y08") == "kapali" {
		t.Skip("closure list already applied; needs a freshly seeded database")
	}
	c := send(t, "POST", "/api/kapatma/ice-aktar", withRaw(s1List))
	wantStatus(t, c, 200)
	b := c.JSON()
	equalJSON(t, path(b, "kapatilan"), jsonOf(s1Roads), "kapatilan")
	equalJSON(t, path(b, "zaten_kapali"), `[]`, "zaten_kapali")
	if num(path(b, "gecmis_kayitlari")) != 7 {
		t.Fatalf("gecmis_kayitlari = %v", path(b, "gecmis_kayitlari"))
	}
	wantStrings(t, isolatedIDs(t, path(b, "izole")), s1Isolated, "izole")
	pops := []any{}
	for _, k := range list(t, path(b, "izole", "koyler"), "koyler") {
		pops = append(pops, path(k, "nufus"))
	}
	equalJSON(t, pops, `[180,95,520,120]`, "populations")
	if num(path(b, "izole", "toplam_nufus")) != 915 || num(path(b, "izole", "koy_sayisi")) != 4 {
		t.Fatalf("izole = %v", path(b, "izole"))
	}
	for _, d := range list(t, path(b, "degisenler"), "degisenler") {
		if path(d, "yol_id") == "Y27" && path(d, "eski_durum") != "riskli" {
			t.Fatalf("Y27 eski_durum = %v, want riskli", path(d, "eski_durum"))
		}
	}
	t.Run("history rows", func(t *testing.T) {
		rows := list(t, getOK(t, "/api/gecmis"), "gecmis")[:7]
		ids := field(t, rows, "yol_id")
		sortStrings(ids)
		wantStrings(t, ids, s1Roads, "history roads")
		for _, g := range rows {
			if path(g, "kim") != "Bitlis Valiliği AKOM — Fırtına Uyarısı No: 2027/03" || path(g, "yeni_durum") != "kapali" {
				t.Fatalf("row = %v", g)
			}
			if !strings.Contains(text(path(g, "gerekce")), "2027/03") || !strings.Contains(text(path(g, "gerekce")), "2027-01-15T21:30") {
				t.Fatalf("gerekce = %v", path(g, "gerekce"))
			}
		}
		if historyCount(t) != before+7 {
			t.Fatalf("history grew by %d", historyCount(t)-before)
		}
	})
	t.Run("closed roads", func(t *testing.T) {
		ids := field(t, list(t, getOK(t, "/api/yollar?durum=kapali"), "kapali"), "id")
		wantStrings(t, ids, []string{"Y08", "Y11", "Y12", "Y14", "Y19", "Y20", "Y22", "Y27"}, "closed roads")
	})
	t.Run("analysis groups", func(t *testing.T) {
		a := getOK(t, "/api/analiz/izole-koyler")
		wantStrings(t, isolatedIDs(t, a), s1Isolated, "koyler")
		equalJSON(t, path(a, "gruplar"),
			`[{"koyler":["K03","K04","K05"],"nufus":795,"sinir_yollari":["Y08","Y11","Y12"]},{"koyler":["K08"],"nufus":120,"sinir_yollari":["Y19","Y20"]}]`, "gruplar")
		open := getOK(t, "/api/analiz/izole-koyler?ac=Y08")
		wantStrings(t, isolatedIDs(t, open), []string{"K08"}, "after ac=Y08")
		equalJSON(t, path(open, "kurtulan"), `["K03","K04","K05"]`, "kurtulan")
		if roadState(t, "Y08") != "kapali" {
			t.Fatalf("simulation changed Y08")
		}
	})
	t.Run("re-import is a no-op", func(t *testing.T) {
		snap, h := roadSnapshot(t), historyCount(t)
		again := send(t, "POST", "/api/kapatma/ice-aktar", withRaw(s1List))
		wantStatus(t, again, 200)
		equalJSON(t, path(again.JSON(), "kapatilan"), `[]`, "kapatilan")
		equalJSON(t, path(again.JSON(), "zaten_kapali"), jsonOf(s1Roads), "zaten_kapali")
		if num(path(again.JSON(), "gecmis_kayitlari")) != 0 || num(path(again.JSON(), "izole", "toplam_nufus")) != 915 {
			t.Fatalf("re-import = %s", again.Body)
		}
		if roadSnapshot(t) != snap || historyCount(t) != h {
			t.Fatalf("re-import changed state")
		}
	})
}
