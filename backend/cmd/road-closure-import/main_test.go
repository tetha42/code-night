package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const officialList = `{"kaynak":"AKOM 1","kapatilan_yollar":["y08","Y11"],"yayin_zamani":"2027-01-15T21:30","not":"n"}`

func listFile(t *testing.T, content string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "list.json")
	if err := os.WriteFile(p, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

func runCLI(args ...string) (int, string, string) {
	var out, errOut bytes.Buffer
	code := run(args, &out, &errOut, http.DefaultClient)
	return code, out.String(), errOut.String()
}

func TestUsageAndLocalValidation(t *testing.T) {
	if code, _, stderr := runCLI(); code != 2 || !strings.Contains(stderr, "Kullanım:") {
		t.Fatalf("code=%d %q", code, stderr)
	}
	if code, _, _ := runCLI("a.json", "b.json"); code != 2 {
		t.Fatalf("two files code=%d", code)
	}
	code, _, stderr := runCLI(listFile(t, `{"kapatilan_yollar":[]}`))
	if code != 1 || !strings.Contains(stderr, "HATA: Kapatma listesi boş") {
		t.Fatalf("code=%d %q", code, stderr)
	}
	if code, _, _ := runCLI("/nonexistent.json"); code != 1 {
		t.Fatalf("missing file code=%d", code)
	}
}

func TestDryRunPreviewsWithoutPosting(t *testing.T) {
	var gotQuery string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/api/analiz/izole-koyler" {
			t.Errorf("unexpected %s %s", r.Method, r.URL)
		}
		gotQuery = r.URL.Query().Get("kapat")
		io.WriteString(w, `{"koy_sayisi":1,"toplam_nufus":180,"koyler":[{"id":"K03","ad":"Köy","ilce":"Ahlat","nufus":180}]}`)
	}))
	defer srv.Close()
	code, out, stderr := runCLI("-dry-run", "-api", srv.URL, listFile(t, officialList))
	if code != 0 || gotQuery != "Y08,Y11" {
		t.Fatalf("code=%d query=%q stderr=%q", code, gotQuery, stderr)
	}
	for _, want := range []string{"Kapatma listesi: AKOM 1 — 2 yol: Y08, Y11", "KURU ÇALIŞMA", "K03 Köy (Ahlat) — nüfus 180", "TOPLAM NÜFUS: 180"} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
}

func TestImportPostsFileAndOverrides(t *testing.T) {
	var gotBody map[string]any
	var gotMethod, gotPath, gotType string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotMethod, gotPath, gotType = r.Method, r.URL.Path, r.Header.Get("Content-Type")
		_ = json.NewDecoder(r.Body).Decode(&gotBody)
		io.WriteString(w, `{"kapatilan":["Y08"],"zaten_kapali":["Y11"],"gecmis_kayitlari":1,"kim":"Vali","izole":{"koy_sayisi":0,"toplam_nufus":0,"koyler":[]}}`)
	}))
	defer srv.Close()
	code, out, stderr := runCLI(listFile(t, officialList), "-api", srv.URL+"/", "-who", "Vali", "-reason", "kar")
	if code != 0 {
		t.Fatalf("code=%d %q", code, stderr)
	}
	if gotMethod != "POST" || gotPath != "/api/kapatma/ice-aktar" || gotType != "application/json" {
		t.Fatalf("%s %s %s", gotMethod, gotPath, gotType)
	}
	if gotBody["kim"] != "Vali" || gotBody["gerekce"] != "kar" || gotBody["kaynak"] != "AKOM 1" || len(gotBody["kapatilan_yollar"].([]any)) != 2 {
		t.Fatalf("body = %v", gotBody)
	}
	for _, want := range []string{"Kapatılan: Y08", "Zaten kapalı (atlandı): Y11", "Geçmişe yazılan kayıt: 1 (kim: Vali)", "(yok — her köy"} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %q in:\n%s", want, out)
		}
	}
}

func TestBareArrayWithoutFlagsSentUnchanged(t *testing.T) {
	var raw string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		raw = string(b)
		io.WriteString(w, `{"kapatilan":[],"zaten_kapali":[],"gecmis_kayitlari":0,"kim":"AKOM","izole":{}}`)
	}))
	defer srv.Close()
	if code, _, e := runCLI("-api", srv.URL, listFile(t, `["Y01"]`)); code != 0 || raw != `["Y01"]` {
		t.Fatalf("code=%d raw=%q %q", code, raw, e)
	}
	if code, _, _ := runCLI("-api", srv.URL, "-who", "X", listFile(t, `["Y01"]`)); code != 0 || !strings.Contains(raw, `"kapatilan_yollar":["Y01"]`) {
		t.Fatalf("wrapped raw=%q", raw)
	}
}

func TestAPIErrorsSurface(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		io.WriteString(w, `{"hata":{"kod":400,"mesaj":"Bilinmeyen yol id: Y99. Hiçbir yol değiştirilmedi."}}`)
	}))
	defer srv.Close()
	code, _, stderr := runCLI("-api", srv.URL, listFile(t, officialList))
	if code != 1 || !strings.Contains(stderr, "HATA: Bilinmeyen yol id: Y99") || !strings.Contains(stderr, "HTTP 400") {
		t.Fatalf("code=%d %q", code, stderr)
	}
	if code, _, _ := runCLI("-dry-run", "-api", "http://127.0.0.1:1", listFile(t, officialList)); code != 1 {
		t.Fatalf("unreachable code=%d", code)
	}
	if code, _, stderr := runCLI("-who", " ", "-api", srv.URL, listFile(t, officialList)); code != 1 || !strings.Contains(stderr, `"kim"`) {
		t.Fatalf("blank who code=%d %q", code, stderr)
	}
}
