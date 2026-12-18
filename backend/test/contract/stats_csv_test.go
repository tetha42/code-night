//go:build contract

package contract_test

import (
	"regexp"
	"strings"
	"testing"
)

func TestStatistics(t *testing.T) {
	g := getOK(t, "/api/istatistik")
	equalJSON(t, path(g, "yollar", "toplam"), `{"sayi":30,"km":482}`, "yollar.toplam")
	equalJSON(t, path(g, "yollar", "durum", "kapali"), `{"sayi":1,"km":14}`, "yollar.durum.kapali")
	equalJSON(t, []any{path(g, "yerlesimler", "merkez_sayisi"), path(g, "yerlesimler", "koy_sayisi")}, `[7,16]`, "yerlesimler")
	equalJSON(t, path(g, "hava"), `{"kayit_sayisi":168,"ilce_sayisi":7}`, "hava")
	if path(g, "saat") != nil {
		t.Fatalf("saat should be null without ?saat")
	}
	s := getOK(t, "/api/istatistik?saat=07")
	ids := field(t, list(t, path(s, "saat", "ulasilamayan", "4x4"), "ulasilamayan"), "id")
	wantStrings(t, ids, []string{"K03", "K04", "K12"}, "4x4 unreachable")
	if num(path(s, "saat", "durum", "kapali", "sayi")) != 7 {
		t.Fatalf("closed at 07 = %v", path(s, "saat", "durum", "kapali", "sayi"))
	}
	wantError(t, get(t, "/api/istatistik?saat=x"), 400)
}

func csvLines(t testing.TB, path string) (*response, []string) {
	t.Helper()
	r := get(t, path)
	wantStatus(t, r, 200)
	body := strings.TrimPrefix(r.Text(), "\uFEFF")
	return r, strings.Split(body, "\r\n")
}

func TestRoadsCSV(t *testing.T) {
	r, plain := csvLines(t, "/api/yollar.csv?durum=kapali")
	if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/csv") {
		t.Fatalf("content-type = %q", ct)
	}
	if cd := r.Header.Get("Content-Disposition"); !strings.Contains(cd, "attachment") || !strings.Contains(cd, "yollar.csv") {
		t.Fatalf("content-disposition = %q", cd)
	}
	want := "id,baslangic,baslangic_ad,bitis,bitis_ad,uzunluk_km,tip,en_yuksek_rakim_m,hava_bolgesi,durum"
	if plain[0] != want {
		t.Fatalf("header = %q\nwant     %q", plain[0], want)
	}
	if len(plain) < 2 || !strings.HasPrefix(plain[1], "Y12,") {
		t.Fatalf("first data row = %v", plain)
	}
	_, risk := csvLines(t, "/api/yollar.csv?saat=03")
	if !regexp.MustCompile(`,durum,saat,skor,hesaplanan_durum,etkin_durum$`).MatchString(risk[0]) {
		t.Fatalf("risk header = %q", risk[0])
	}
	for _, line := range risk {
		if strings.HasPrefix(line, "Y29,") {
			if !strings.HasSuffix(line, ",acik,03:00,7,kapali,kapali") {
				t.Fatalf("Y29 row = %q", line)
			}
			wantError(t, get(t, "/api/yollar.csv?saat=99"), 400)
			return
		}
	}
	t.Fatalf("Y29 row missing from risk csv")
}

func TestRoadsCSVAllRowsUseCRLF(t *testing.T) {
	r := get(t, "/api/yollar.csv")
	wantStatus(t, r, 200)
	body := strings.TrimPrefix(r.Text(), "\uFEFF")
	if strings.Contains(strings.ReplaceAll(body, "\r\n", ""), "\n") {
		t.Fatalf("bare LF found; rows must end with CRLF")
	}
	lines := strings.Split(strings.TrimSuffix(body, "\r\n"), "\r\n")
	if len(lines) != 31 {
		t.Fatalf("csv lines = %d, want header + 30", len(lines))
	}
	columns := strings.Count(lines[0], ",")
	for i, l := range lines {
		if strings.Count(l, ",") != columns {
			t.Fatalf("row %d has a different column count: %q", i, l)
		}
	}
}

func TestHistoryCSVHeader(t *testing.T) {
	r := get(t, "/api/gecmis.csv")
	wantStatus(t, r, 200)
	if ct := r.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/csv") {
		t.Fatalf("content-type = %q", ct)
	}
	if cd := r.Header.Get("Content-Disposition"); !strings.Contains(cd, "gecmis.csv") {
		t.Fatalf("content-disposition = %q", cd)
	}
	first := strings.SplitN(strings.TrimPrefix(r.Text(), "\uFEFF"), "\r\n", 2)[0]
	for _, col := range []string{"id", "yol_id", "kim", "ne_zaman", "eski_durum", "yeni_durum", "gerekce"} {
		if !strings.Contains(first, col) {
			t.Fatalf("history csv header %q lacks %q", first, col)
		}
	}
}
