package coreapi

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestHealthAndNotFoundShapes(t *testing.T) {
	e := newEnv(t, nil)
	if body := e.do("GET", "/health", "").Body.String(); body != `{"hava_arizasi":false,"ok":true,"servis":"cekirdek"}` {
		t.Fatalf("health: %s", body)
	}
	if msg := errMessage(t, e.do("GET", "/api/yok", ""), 404); msg != "API adresi bulunamadı: GET /api/yok" {
		t.Fatal(msg)
	}
	rec := e.do("DELETE", "/api/yollar/Y01", "")
	errMessage(t, rec, 405)
	if rec.Header().Get("Allow") != "GET, PATCH, PUT, OPTIONS" {
		t.Fatalf("Allow: %q", rec.Header().Get("Allow"))
	}
	if rec := e.do("OPTIONS", "/api/yollar", ""); rec.Code != 204 {
		t.Fatalf("preflight %d", rec.Code)
	}
}

func TestInternalKeyCheckedBefore404And405(t *testing.T) {
	e := newEnv(t, nil)
	for _, target := range []string{"/ic/yok", "/ic/yollar", "/ic/", "/ic"} {
		errMessage(t, e.do("GET", target, ""), 401)
	}
	errMessage(t, e.do("DELETE", "/ic/yollar", "", ServiceKeyHeader, "yanlis"), 401)
	errMessage(t, e.do("GET", "/ic/yok", "", ServiceKeyHeader, "gizli"), 404)
	errMessage(t, e.do("DELETE", "/ic/yollar", "", ServiceKeyHeader, "gizli"), 405)
	if rec := e.do("GET", "/ic/yollar", "", ServiceKeyHeader, "gizli"); rec.Code != 200 {
		t.Fatalf("with key: %d", rec.Code)
	}
}

func TestRoadStatusChangeOrderAndValidation(t *testing.T) {
	e := newEnv(t, nil)
	errMessage(t, e.do("PATCH", "/api/yollar/Y99/durum", "{bozuk"), 404) // 404 before body validation
	if m := errMessage(t, e.do("PATCH", "/api/yollar/Y01", "{bozuk"), 400); m != "İstek gövdesi geçerli bir JSON değil." {
		t.Fatal(m)
	}
	if m := errMessage(t, e.do("PATCH", "/api/yollar/Y01", `{"durum":"uçuk","kim":"a","gerekce":"b"}`), 400); m !=
		`Geçersiz durum değeri: "uçuk". Geçerli değerler: acik, riskli, kapali.` {
		t.Fatal(m)
	}
	if m := errMessage(t, e.do("PATCH", "/api/yollar/Y01", `{"gerekce":"b","kim":"a"}`), 400); !strings.Contains(m, "değeri: null.") {
		t.Fatal(m)
	}
	if m := errMessage(t, e.do("PUT", "/api/yollar/Y01/durum", `{"durum":"kapali","kim":" ","gerekce":"b"}`), 400); m != `"kim" alanı zorunludur ve boş olamaz.` {
		t.Fatal(m)
	}
	if m := errMessage(t, e.do("PATCH", "/api/yollar/Y01", `{"durum":"acik","kim":"a","gerekce":"b"}`), 400); m != `Yol Y01 zaten "acik" durumunda; değişiklik yok.` {
		t.Fatal(m)
	}
	if len(e.repo.history) != 0 {
		t.Fatal("rejected updates must not write history")
	}
	rec := e.do("PATCH", "/api/yollar/Y01", `{"durum":"kapali","kim":" Vali ","gerekce":"Çığ"}`)
	if rec.Code != 200 {
		t.Fatalf("update: %d %s", rec.Code, rec.Body.String())
	}
	got := decode(t, rec)
	if got["yol"].(map[string]any)["durum"] != "kapali" || got["gecmis_kaydi"].(map[string]any)["kim"] != "Vali" {
		t.Fatalf("update body: %v", got)
	}
}

func TestClosureImportArchivesRawBodyBestEffort(t *testing.T) {
	e := newEnv(t, nil)
	raw := `{"kaynak":"AKOM","kapatilan_yollar":["y01"," Y02"]}`
	rec := e.do("POST", "/api/kapatma/ice-aktar", raw)
	if rec.Code != 200 {
		t.Fatalf("import: %d %s", rec.Code, rec.Body.String())
	}
	got := decode(t, rec)
	if got["kim"] != "AKOM" || got["gecmis_kayitlari"].(float64) != 2 {
		t.Fatalf("body: %v", got)
	}
	archived := 0
	for k, v := range e.objects.data {
		if strings.HasPrefix(k, "archive/closures/") && strings.HasSuffix(k, ".json") && string(v) == raw {
			archived++
		}
	}
	if archived != 1 {
		t.Fatalf("raw body not archived: %v", e.objects.data)
	}
	// archive failure never fails the request
	e.objects.fail = true
	if rec := e.do("POST", "/api/kapatma/ice-aktar", `["Y01"]`); rec.Code != 200 {
		t.Fatalf("archive failure leaked: %d", rec.Code)
	}
}

func TestClosureImportErrors(t *testing.T) {
	e := newEnv(t, nil)
	rec := e.do("POST", "/api/kapatma/ice-aktar", `["Y01","Y77","y88"]`)
	if m := errMessage(t, rec, 400); m != "Bilinmeyen yol id: Y77, Y88. Hiçbir yol değiştirilmedi." {
		t.Fatal(m)
	}
	det := decode(t, rec)["hata"].(map[string]any)["ayrintilar"].(map[string]any)["bilinmeyen_yollar"].([]any)
	if len(det) != 2 {
		t.Fatalf("details: %v", det)
	}
	if len(e.repo.history) != 0 || len(e.objects.data) != 0 {
		t.Fatal("failed import must write and archive nothing")
	}
	errMessage(t, e.do("POST", "/api/kapatma/ice-aktar", ""), 400)
	errMessage(t, e.do("POST", "/api/kapatma/ice-aktar", `[]`), 400)
	errMessage(t, e.do("POST", "/api/kapatma/ice-aktar", `{"kapatilan_yollar":["Y01"],"kim":" "}`), 400)
}

func TestIsolationSimulation(t *testing.T) {
	e := newEnv(t, nil)
	rec := e.do("GET", "/api/analiz/izole-koyler?kapat=y01", "")
	got := decode(t, rec)
	if got["koy_sayisi"].(float64) != 2 || got["toplam_nufus"].(float64) != 200 || got["yazildi"] != false {
		t.Fatalf("analysis: %v", got)
	}
	errMessage(t, e.do("GET", "/api/analiz/izole-koyler?kapat=Y01&ac=Y01", ""), 400)
	errMessage(t, e.do("GET", "/api/analiz/izole-koyler?kapat=Y55", ""), 400)
}

func TestWeatherFaultToggle(t *testing.T) {
	e := newEnv(t, nil)
	key := []string{ServiceKeyHeader, "gizli"}
	errMessage(t, e.do("POST", "/api/ajan/ariza", `{"hava":true}`), 415)
	if rec := e.do("POST", "/api/ajan/ariza", `{"hava":true}`, "Content-Type", "application/json"); rec.Code != 200 ||
		rec.Body.String() != `{"hava":true}` {
		t.Fatalf("toggle: %d %s", rec.Code, rec.Body.String())
	}
	if m := errMessage(t, e.do("GET", "/ic/hava", "", key...), 503); m != "Hava verisi alınamıyor." {
		t.Fatal(m)
	}
	errMessage(t, e.do("GET", "/ic/hava?saat=99", "", key...), 400) // validation before outage
	errMessage(t, e.do("POST", "/ic/risk", `{"saat":7}`, key...), 503)
	errMessage(t, e.do("POST", "/api/ajan/ariza", `{"hava":"x"}`, "Content-Type", "application/json"), 400)
	e.do("POST", "/ic/ariza", `{"hava":false}`, append(key, "Content-Type", "application/json")...)
	if e.srv.WeatherFault() {
		t.Fatal("fault must be off")
	}
}

func TestAgentProxyAddsKeyAndMapsFailures(t *testing.T) {
	var gotKey, gotBody string
	agent := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotKey = r.Header.Get(ServiceKeyHeader)
		switch r.URL.Path {
		case "/sor":
			b := make([]byte, 100)
			n, _ := r.Body.Read(b)
			gotBody = string(b[:n])
			w.WriteHeader(422)
			_, _ = w.Write([]byte(`{"hata":{"kod":422,"mesaj":"x"}}`))
		case "/health":
			_, _ = w.Write([]byte(`{"ok":true}`))
		case "/adimlar":
			_, _ = w.Write([]byte(r.URL.RawQuery))
		case "/yavas":
			time.Sleep(time.Second)
		}
	}))
	defer agent.Close()
	e := newEnv(t, func(c *Config) { c.AgentURL = agent.URL })
	rec := e.do("POST", "/api/ajan/sor", `{"soru":"merhaba"}`)
	if rec.Code != 422 || gotKey != "gizli" || gotBody != `{"soru":"merhaba"}` {
		t.Fatalf("proxy: %d key=%q body=%q", rec.Code, gotKey, gotBody)
	}
	if rec := e.do("GET", "/api/ajan/durum", ""); rec.Code != 200 || rec.Body.String() != `{"ok":true}` {
		t.Fatalf("durum: %d %s", rec.Code, rec.Body.String())
	}
	errMessage(t, e.do("GET", "/api/ajan/adimlar?son=5", ""), 502) // "son=5" is not JSON
	dead := newEnv(t, nil)
	if m := errMessage(t, dead.do("GET", "/api/ajan/durum", ""), 502); m != "Ajan servisine ulaşılamıyor." {
		t.Fatal(m)
	}
}

func TestStaticServing(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "index.html"), "<h1>ana</h1>")
	writeFile(t, filepath.Join(root, "sw.js"), "//sw")
	writeFile(t, filepath.Join(root, "manifest.webmanifest"), "{}")
	writeFile(t, filepath.Join(root, "css", "a.css"), "a{}")
	secret := filepath.Join(filepath.Dir(root), "gizli.txt")
	writeFile(t, secret, "SECRET")
	_ = os.Symlink(secret, filepath.Join(root, "link.txt"))
	e := newEnv(t, func(c *Config) { c.WebRoot = root })
	if rec := e.do("GET", "/", ""); rec.Body.String() != "<h1>ana</h1>" || rec.Header().Get("Cache-Control") != "no-cache" ||
		rec.Header().Get("Content-Type") != "text/html; charset=utf-8" {
		t.Fatalf("index: %v %q", rec.Header(), rec.Body.String())
	}
	if rec := e.do("GET", "/sw.js", ""); rec.Header().Get("Service-Worker-Allowed") != "/" ||
		rec.Header().Get("Content-Type") != "text/javascript; charset=utf-8" {
		t.Fatalf("sw: %v", rec.Header())
	}
	if rec := e.do("GET", "/manifest.webmanifest", ""); rec.Header().Get("Content-Type") != "application/manifest+json; charset=utf-8" {
		t.Fatalf("manifest: %v", rec.Header())
	}
	if rec := e.do("GET", "/css/a.css", ""); rec.Header().Get("Content-Type") != "text/css; charset=utf-8" {
		t.Fatal("css type")
	}
	for _, p := range []string{"/../gizli.txt", "/%2e%2e/gizli.txt", "/css/../../gizli.txt", "/link.txt"} {
		if rec := e.do("GET", p, ""); strings.Contains(rec.Body.String(), "SECRET") {
			t.Fatalf("traversal leaked via %s", p)
		}
	}
	if rec := e.do("GET", "/yok.js", ""); rec.Code != 404 || rec.Body.String() != "Dosya bulunamadı" {
		t.Fatalf("404: %d %q", rec.Code, rec.Body.String())
	}
	if rec := e.do("POST", "/index.html", ""); rec.Code != 405 || rec.Header().Get("Allow") != "GET, HEAD" {
		t.Fatalf("405: %d", rec.Code)
	}
	if rec := e.do("HEAD", "/", ""); rec.Code != 200 || rec.Body.Len() != 0 {
		t.Fatalf("HEAD: %d %d", rec.Code, rec.Body.Len())
	}
}

func TestAssetEndpoints(t *testing.T) {
	e := newEnv(t, nil)
	e.objects.data["seed/hava.json"] = []byte(`[1,2]`)
	list := decode(t, e.do("GET", "/api/varliklar?onek=seed/", ""))
	if list["sayi"].(float64) != 1 {
		t.Fatalf("list: %v", list)
	}
	rec := e.do("GET", "/api/varliklar/seed/hava.json", "")
	if rec.Code != 200 || rec.Body.String() != `[1,2]` || rec.Header().Get("ETag") != `"abc123"` ||
		!strings.Contains(rec.Header().Get("Cache-Control"), "no-cache") {
		t.Fatalf("asset: %d %v", rec.Code, rec.Header())
	}
	if rec := e.do("GET", "/api/varliklar/seed/hava.json", "", "If-None-Match", `W/"abc123"`); rec.Code != 304 || rec.Body.Len() != 0 {
		t.Fatalf("304: %d", rec.Code)
	}
	errMessage(t, e.do("GET", "/api/varliklar/yok.json", ""), 404)
}

func TestCSVAndSettlementRoutes(t *testing.T) {
	e := newEnv(t, nil)
	rec := e.do("GET", "/api/yollar.csv?ayrac=noktali_virgul", "")
	if rec.Code != 200 || !strings.HasPrefix(rec.Body.String(), "\uFEFFid;baslangic;baslangic_ad;") ||
		rec.Header().Get("Content-Disposition") != `attachment; filename="yollar.csv"` {
		t.Fatalf("csv: %d %q %v", rec.Code, rec.Body.String(), rec.Header())
	}
	if rec := e.do("GET", "/api/yerlesimler.csv", ""); !strings.Contains(rec.Body.String(), "K01,Tatvan,Tatvan,merkez,0,0,0,true,\r\n") {
		t.Fatalf("settlement csv: %q", rec.Body.String())
	}
	errMessage(t, e.do("GET", "/api/yollar.csv?ayrac=tab", ""), 400)
	errMessage(t, e.do("GET", "/api/yollar?durum=x", ""), 400)
	errMessage(t, e.do("GET", "/api/yollar/Y99/gecmis", ""), 404)
}
