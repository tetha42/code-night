package seedaudit

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func mustJSON(t testing.TB, s string) any {
	t.Helper()
	var v any
	if err := json.Unmarshal([]byte(s), &v); err != nil {
		t.Fatalf("bad test json: %v", err)
	}
	return v
}

const goodCenter = `{"id":"M1","ad":"Tatvan","ilce":"Tatvan","rakim_m":1650,"lat":38.5,"lon":42.3,"hastane":true}`
const goodVillage = `{"id":"K1","ad":"Köy","ilce":"Tatvan","rakim_m":1700,"lat":38.6,"lon":42.4,"nufus":120}`

func settlementsOf(centers, villages string) string {
	return `{"merkezler":[` + centers + `],"koyler":[` + villages + `]}`
}

func road(extra string) string {
	base := map[string]any{"id": "Y1", "baslangic": "M1", "bitis": "K1", "uzunluk_km": 12.5,
		"tip": "asfalt", "en_yuksek_rakim_m": 1800, "hava_bolgesi": "Tatvan", "durum": "acik"}
	var over map[string]any
	_ = json.Unmarshal([]byte(extra), &over)
	for k, v := range over {
		if v == "__delete__" {
			delete(base, k)
		} else {
			base[k] = v
		}
	}
	b, _ := json.Marshal(base)
	return string(b)
}

func find(r Report, record, kind string) *Issue {
	for i := range r.Issues {
		if r.Issues[i].Record == record && r.Issues[i].Kind == kind {
			return &r.Issues[i]
		}
	}
	return nil
}

func TestCleanDataHasNoIssues(t *testing.T) {
	r := Audit(mustJSON(t, settlementsOf(goodCenter, goodVillage)), mustJSON(t, "["+road("{}")+"]"))
	if len(r.Issues) != 0 || len(r.Settlements) != 2 || len(r.Roads) != 1 {
		t.Fatalf("unexpected report: %+v", r)
	}
	if r.Settlements[1]["tur"] != "koy" || r.Err() != nil {
		t.Fatalf("kind not added or Err non-nil")
	}
}

func TestDirtySettlements(t *testing.T) {
	cases := []struct {
		name, village, kind, want string
		severity                  string
	}{
		{"string with dot", `{"id":"K2","ad":"A","ilce":"Tatvan","rakim_m":"1.680","lat":38.6,"lon":42.4,"nufus":5}`, KindInvalid, `rakim_m sayı değil: "1.680"`, SeverityError},
		{"negative altitude", `{"id":"K2","ad":"A","ilce":"Tatvan","rakim_m":-1450,"lat":38.6,"lon":42.4,"nufus":5}`, KindInvalid, "rakim_m aralık dışında (0–4500): -1450", SeverityError},
		{"lat out of range", `{"id":"K2","ad":"A","ilce":"Tatvan","rakim_m":10,"lat":48.6,"lon":42.4,"nufus":5}`, KindInvalid, "lat aralık dışında (37.5–39.5): 48.6", SeverityError},
		{"missing name", `{"id":"K2","ilce":"Tatvan","rakim_m":10,"lat":38.6,"lon":42.4,"nufus":5}`, KindMissing, "ad alanı yok ya da boş", SeverityError},
		{"blank district", `{"id":"K2","ad":"A","ilce":"  ","rakim_m":10,"lat":38.6,"lon":42.4,"nufus":5}`, KindMissing, "ilce alanı yok ya da boş", SeverityError},
		{"missing lon", `{"id":"K2","ad":"A","ilce":"Tatvan","rakim_m":10,"lat":38.6,"nufus":5}`, KindMissing, "lon alanı yok ya da boş", SeverityError},
		{"fractional population", `{"id":"K2","ad":"A","ilce":"Tatvan","rakim_m":10,"lat":38.6,"lon":42.4,"nufus":1.5}`, KindInvalid, "nufus negatif olmayan tam sayı olmalı: 1.5", SeverityError},
		{"unknown population", `{"id":"K2","ad":"A","ilce":"Tatvan","rakim_m":10,"lat":38.6,"lon":42.4,"nufus":null}`, KindMissing, "nufus alanı yok ya da boş (köy nüfusu bilinmiyor)", SeverityWarning},
		{"id not string", `{"id":7,"ad":"A"}`, KindMissing, "id alanı yok ya da metin değil: 7", SeverityError},
		{"not an object", `"x"`, KindInvalid, `kayıt nesne değil: "x"`, SeverityError},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := Audit(mustJSON(t, settlementsOf(goodCenter, goodVillage+","+tc.village)), []any{})
			var got *Issue
			for i := range r.Issues {
				if r.Issues[i].Kind == tc.kind && r.Issues[i].Problem == tc.want {
					got = &r.Issues[i]
				}
			}
			if got == nil || got.Severity != tc.severity || got.File != "yerlesimler" {
				t.Fatalf("want %q (%s); issues: %+v", tc.want, tc.severity, r.Issues)
			}
			wantClean := 2
			if tc.severity == SeverityWarning {
				wantClean = 3
			}
			if len(r.Settlements) != wantClean {
				t.Fatalf("clean settlements = %d, want %d", len(r.Settlements), wantClean)
			}
		})
	}
}

func TestCenterWithoutHospitalWarns(t *testing.T) {
	r := Audit(mustJSON(t, settlementsOf(`{"id":"M2","ad":"A","ilce":"B","rakim_m":1,"lat":38,"lon":42}`, "")), []any{})
	i := find(r, "M2", KindInconsistent)
	if i == nil || i.Severity != SeverityWarning || i.Problem != "ilçe merkezinde hastane işareti yok: yok" || len(r.Settlements) != 1 {
		t.Fatalf("got %+v", r.Issues)
	}
}

func TestDuplicateSettlementReportsDiff(t *testing.T) {
	dup := strings.Replace(goodVillage, `"nufus":120`, `"nufus":130`, 1)
	r := Audit(mustJSON(t, settlementsOf(goodCenter, goodVillage+","+dup+","+goodVillage)), []any{})
	i := find(r, "K1", KindDuplicate)
	if i == nil || i.Problem != "aynı id birden fazla kez var; farklı alanlar: nufus: 120 ≠ 130" {
		t.Fatalf("got %+v", r.Issues)
	}
	var exact int
	for _, is := range r.Issues {
		if strings.HasSuffix(is.Problem, "(birebir kopya)") {
			exact++
		}
	}
	if exact != 1 || len(r.Settlements) != 2 {
		t.Fatalf("exact=%d settlements=%d", exact, len(r.Settlements))
	}
}

func TestDirtyRoads(t *testing.T) {
	cases := []struct{ name, patch, kind, want string }{
		{"dangling start", `{"baslangic":"K99"}`, KindInconsistent, `baslangic dosyada olmayan bir yerleşimi gösteriyor: "K99"`},
		{"dangling end", `{"bitis":"X"}`, KindInconsistent, `bitis dosyada olmayan bir yerleşimi gösteriyor: "X"`},
		{"self loop", `{"bitis":"M1"}`, KindInconsistent, "başlangıç ve bitiş aynı yerleşim: M1"},
		{"missing end", `{"bitis":"__delete__"}`, KindMissing, "bitis alanı yok ya da boş"},
		{"negative length", `{"uzunluk_km":-3}`, KindInvalid, "uzunluk_km sıfırdan büyük olmalı: -3"},
		{"too long", `{"uzunluk_km":301}`, KindInvalid, "uzunluk_km aralık dışında (-Infinity–300): 301"},
		{"string length", `{"uzunluk_km":"1.680"}`, KindInvalid, `uzunluk_km sayı değil: "1.680"`},
		{"negative altitude", `{"en_yuksek_rakim_m":-1450}`, KindInvalid, "en_yuksek_rakim_m aralık dışında (0–4500): -1450"},
		{"bad type", `{"tip":"asflat"}`, KindInvalid, `tip "asflat" geçersiz (asfalt / stabilize / toprak)`},
		{"missing type", `{"tip":"__delete__"}`, KindMissing, "tip alanı yok ya da boş"},
		{"bad status", `{"durum":"kapalı"}`, KindInvalid, `durum "kapalı" geçersiz (acik / riskli / kapali)`},
		{"unknown region", `{"hava_bolgesi":"Mars"}`, KindInconsistent, `hava_bolgesi bilinen bir ilçe değil: "Mars"`},
		{"missing region", `{"hava_bolgesi":"__delete__"}`, KindMissing, "hava_bolgesi alanı yok ya da boş"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := Audit(mustJSON(t, settlementsOf(goodCenter, goodVillage)), mustJSON(t, "["+road(tc.patch)+"]"))
			i := find(r, "Y1", tc.kind)
			if i == nil || i.Problem != tc.want || i.Severity != SeverityError || i.File != "yollar" {
				t.Fatalf("want %q; issues %+v", tc.want, r.Issues)
			}
			if len(r.Roads) != 0 || !r.HasErrors() || r.Err() == nil {
				t.Fatal("dirty road must be rejected")
			}
		})
	}
}

func TestRoadToRejectedSettlementAndLowPeak(t *testing.T) {
	bad := `{"id":"K2","ad":"A","ilce":"Tatvan","rakim_m":"x","lat":38.6,"lon":42.4,"nufus":5}`
	r := Audit(mustJSON(t, settlementsOf(goodCenter, goodVillage+","+bad)), mustJSON(t, "["+road(`{"bitis":"K2"}`)+","+road(`{"id":"Y2","en_yuksek_rakim_m":1000}`)+"]"))
	if i := find(r, "Y1", KindInconsistent); i == nil || !strings.Contains(i.Problem, "kaydı hatalı olduğu için alınmayan") {
		t.Fatalf("got %+v", r.Issues)
	}
	w := find(r, "Y2", KindInconsistent)
	if w == nil || w.Severity != SeverityWarning || len(r.Roads) != 1 ||
		w.Problem != "en yüksek rakım 1000 m, ucundaki Tatvan yerleşiminden (1650 m) alçak" {
		t.Fatalf("got %+v", r.Issues)
	}
}

func TestDuplicateRoads(t *testing.T) {
	r := Audit(mustJSON(t, settlementsOf(goodCenter, goodVillage)), mustJSON(t, "["+road("{}")+","+road(`{"uzunluk_km":99}`)+"]"))
	i := find(r, "Y1", KindDuplicate)
	if i == nil || i.Problem != "aynı id birden fazla kez var; farklı alanlar: uzunluk_km: 12.5 ≠ 99" || len(r.Roads) != 1 {
		t.Fatalf("got %+v", r.Issues)
	}
}

func TestWrongRootShapes(t *testing.T) {
	r := Audit(mustJSON(t, `[]`), mustJSON(t, `{}`))
	if r.ErrorCount != 2 || r.Issues[0].Problem != "kök { merkezler, koyler } nesnesi olmalı" || r.Issues[1].Problem != "kök bir dizi olmalı" {
		t.Fatalf("got %+v", r.Issues)
	}
	r = Audit(mustJSON(t, `{"merkezler":"x"}`), nil)
	if r.ErrorCount != 3 || r.Issues[0].Problem != "merkezler dizisi yok" {
		t.Fatalf("got %+v", r.Issues)
	}
}

func TestTextReportAndError(t *testing.T) {
	r := Audit(mustJSON(t, settlementsOf(goodCenter, goodVillage)), mustJSON(t, "["+road(`{"tip":"asflat"}`)+"]"))
	want := "Veri denetimi: 1 hata, 0 uyarı\n" +
		"  HATA   Y1     yollar       gecersiz  tip \"asflat\" geçersiz (asfalt / stabilize / toprak)\n" +
		"İçe alınabilir: 2 yerleşim, 0 yol"
	if got := r.Text(); got != want {
		t.Fatalf("text:\n%s\nwant:\n%s", got, want)
	}
	ve, ok := AsValidationError(r.Err())
	if !ok || ve.Error() != `Veri denetimi: 1 hata, 0 uyarı; içe aktarılmadı. İlk hata: Y1 — tip "asflat" geçersiz (asfalt / stabilize / toprak)` {
		t.Fatalf("err: %v", r.Err())
	}
	if !strings.Contains(r.IssuesJSON(), `"onem": "hata"`) {
		t.Fatal(r.IssuesJSON())
	}
}

func TestAuditBytesBrokenJSONAndBOM(t *testing.T) {
	r := AuditBytes([]byte("{nope"), append([]byte{0xEF, 0xBB, 0xBF}, []byte("[]")...))
	if r.ErrorCount != 1 || r.Issues[0].Record != "(dosya)" || !strings.HasPrefix(r.Issues[0].Problem, "okunamadı: ") {
		t.Fatalf("got %+v", r.Issues)
	}
}

func TestAuditFilesMissingFile(t *testing.T) {
	r := AuditFiles(filepath.Join(t.TempDir(), "nope.json"), filepath.Join(t.TempDir(), "nope2.json"))
	if r.ErrorCount != 2 || !r.HasErrors() {
		t.Fatalf("got %+v", r.Issues)
	}
}

func TestRealSeedDataIsClean(t *testing.T) {
	dir := filepath.Join("..", "..", "..", "data", "seed")
	if _, err := os.Stat(dir); err != nil {
		t.Skip("seed dir not found")
	}
	r := AuditFiles(filepath.Join(dir, "yerlesimler.json"), filepath.Join(dir, "yollar.json"))
	if r.HasErrors() {
		t.Fatalf("seed data has errors:\n%s", r.Text())
	}
	if len(r.Settlements) == 0 || len(r.Roads) == 0 {
		t.Fatal("seed data produced no records")
	}
}

func FuzzAuditNeverPanics(f *testing.F) {
	f.Add([]byte(settlementsOf(goodCenter, goodVillage)), []byte("["+road("{}")+"]"))
	f.Add([]byte(`null`), []byte(`[null, 1, "x", [], {"id":null}]`))
	f.Add([]byte(`{"merkezler":[{"id":"A","rakim_m":1e999}],"koyler":[[],{}]}`), []byte(`[{"id":"A","baslangic":{},"bitis":[]}]`))
	f.Add([]byte("\xef\xbb\xbf{"), []byte(`{"a":`))
	f.Fuzz(func(t *testing.T, s, r []byte) {
		rep := AuditBytes(s, r)
		_ = rep.Text()
		_ = rep.IssuesJSON()
		_ = rep.Err()
		if rep.ErrorCount < 0 {
			t.Fatal("negative count")
		}
	})
}
