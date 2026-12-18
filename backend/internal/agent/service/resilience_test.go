package service_test

import (
	"context"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/tetha42/code-night/backend/internal/agent/service"
)

func askHour(t *testing.T, base string, hour int) reply {
	t.Helper()
	return ask(t, base, "Saat "+itoa(hour)+"'de Sarıçiçek'ten ambulans çıkarsa hangi hastaneye gider?", -1)
}

func itoa(n int) string { return strconv.Itoa(n) }

var lastKnownSameHour = regexp.MustCompile(`^son bilinen \(10:00 verisi, (az önce alındı|\d+ dk önce alındı); hava servisine ulaşılamadı, HTTP 503\)$`)

func TestLastKnownWeatherSameHour(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	fresh := askHour(t, a.URL, 10)
	if fresh.Body["hava_verisi"] != "güncel" {
		t.Fatalf("fresh: %v", fresh.Body["hava_verisi"])
	}
	core.SetWeatherOutage(true)
	r := askHour(t, a.URL, 10)
	if r.Status != 200 || !lastKnownSameHour.MatchString(r.Body["hava_verisi"].(string)) {
		t.Fatalf("hava_verisi = %v", r.Body["hava_verisi"])
	}
	found := false
	for _, g := range strs(r.Body["gerekce"]) {
		found = found || strings.Contains(g, "son bilinen hava kaydıyla")
	}
	if !found {
		t.Fatalf("rationale must say it: %v", r.Body["gerekce"])
	}
	if !reflect.DeepEqual(routeOf(r), routeOf(fresh)) || r.Body["sonuc"].(obj)["maliyet"] != fresh.Body["sonuc"].(obj)["maliyet"] {
		t.Fatal("same weather must give the same result")
	}
	calls := core.Calls("/ic/rota")
	if n := len(list(calls[len(calls)-1].Body["hava"])); n != 7 {
		t.Fatalf("weather must still be in the body during the outage, got %d", n)
	}
	if !hasStep(r, "hava_son_bilinen") || findStep(t, r, "arac:hava_getir")["ozet"].(obj)["sonuc"] != "son_bilinen" {
		t.Fatalf("steps = %v", stepNames(r))
	}
	if r.Body["hava_durumu"].(obj)["tur"] != "son_bilinen" {
		t.Fatalf("hava_durumu = %v", r.Body["hava_durumu"])
	}
}

func TestLastKnownWeatherFallsBackToEarlierHour(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	askHour(t, a.URL, 10)
	core.SetWeatherOutage(true)
	r := askHour(t, a.URL, 13)
	if label := r.Body["hava_verisi"].(string); !strings.HasPrefix(label, "son bilinen (10:00 verisi — 13:00 için kayıt yoktu, ") {
		t.Fatalf("label = %q", label)
	}
	calls := core.Calls("/ic/rota")
	body := calls[len(calls)-1].Body
	if body["saat"] != 13.0 {
		t.Fatalf("hour = %v", body["saat"])
	}
	for _, rec := range list(body["hava"]) {
		if _, has := rec.(obj)["saat"]; has {
			t.Fatal("hour field must be stripped")
		}
		if _, has := rec.(obj)["zaman"]; has {
			t.Fatal("time field must be stripped")
		}
	}
	want, _ := core.route(obj{"kaynak": "K08", "arac": "4x4", "saat": 13.0, "hava": body["hava"]}, nil, false)
	if r.Body["sonuc"].(obj)["maliyet"] != want.(obj)["maliyet"] {
		t.Fatalf("cost %v != %v", r.Body["sonuc"].(obj)["maliyet"], want.(obj)["maliyet"])
	}
}

func TestEmptyCacheComputesWithoutWeather(t *testing.T) {
	core := newFakeCore(t, testKey)
	core.SetWeatherOutage(true)
	a := startAgent(t, core.URL, nil)
	r := askHour(t, a.URL, 7)
	if r.Status != 200 || !strings.HasPrefix(r.Body["hava_verisi"].(string), "yok (hava hiç alınamadı; yalnız kayıtlı yol durumları") {
		t.Fatalf("%d %v", r.Status, r.Body["hava_verisi"])
	}
	if body := core.Calls("/ic/rota")[0].Body; body["hava"] != nil {
		t.Fatalf("hava must be null, got %v", body["hava"])
	}
	found := false
	for _, g := range strs(r.Body["gerekce"]) {
		found = found || strings.Contains(g, "etkisi YOK sayıldı")
	}
	if !found || !hasStep(r, "hava_yok") || len(routeOf(r)) == 0 {
		t.Fatalf("steps %v rationale %v", stepNames(r), r.Body["gerekce"])
	}
}

func TestLastKnownWeatherSurvivesRestart(t *testing.T) {
	core := newFakeCore(t, testKey)
	dir := t.TempDir()
	first := startAgent(t, core.URL, func(o *service.Options) { o.DataDir = dir })
	askHour(t, first.URL, 10)
	file := filepath.Join(dir, "son-hava.json")
	raw, err := os.ReadFile(file)
	if err != nil || !strings.Contains(string(raw), `"10"`) {
		t.Fatalf("cache file: %v %s", err, raw)
	}

	core.SetWeatherOutage(true) // the new process cannot fetch weather at all
	second := startAgent(t, core.URL, func(o *service.Options) { o.DataDir = dir })
	health := call(t, second.URL, "/health", reqOpt{})
	if health.Body["son_hava"].(obj)["saat_sayisi"] != 1.0 {
		t.Fatalf("health = %s", health.Raw)
	}
	if r := askHour(t, second.URL, 10); !strings.HasPrefix(r.Body["hava_verisi"].(string), "son bilinen (10:00 verisi") {
		t.Fatalf("label = %v", r.Body["hava_verisi"])
	}
	if !anyLineContains(second.Lines(), `"ad":"baslangic"`, `"son_hava_diskten":1`) {
		t.Fatal("startup must report the hours loaded from disk")
	}
}

func TestCorruptCacheFileDoesNotBlockStartup(t *testing.T) {
	core := newFakeCore(t, testKey)
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "son-hava.json"), []byte("{bozuk"), 0o644); err != nil {
		t.Fatal(err)
	}
	a := startAgent(t, core.URL, func(o *service.Options) { o.DataDir = dir })
	if h := call(t, a.URL, "/health", reqOpt{}); h.Body["son_hava"] != nil {
		t.Fatalf("son_hava = %v", h.Body["son_hava"])
	}
	if !anyLineContains(a.Lines(), "son_hava_okunamadi") {
		t.Fatal("corruption must be logged")
	}
}

func TestWarmUpFetchesAll24HoursOnce(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, func(o *service.Options) { o.WarmUp = true })
	waitUntil(t, "warm-up", func() bool { s := a.Svc.Cache.Summary(); return s != nil && s.HourCount == 24 })
	n := 0
	for _, c := range core.Calls("/ic/hava") {
		if c.Query == "" {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("warm-up calls = %d", n)
	}
}

func TestWarmUpRetriesWithoutBlockingStartup(t *testing.T) {
	core := newFakeCore(t, testKey)
	core.SetWeatherOutage(true)
	a := startAgent(t, core.URL, func(o *service.Options) { o.WarmUp = true; o.WarmUpWait = 30 * time.Millisecond })
	if call(t, a.URL, "/health", reqOpt{}).Status != 200 {
		t.Fatal("startup must not wait for the warm-up")
	}
	waitUntil(t, "retries", func() bool { return len(core.Calls("/ic/hava")) >= 3 })
	core.SetWeatherOutage(false)
	waitUntil(t, "recovery", func() bool { s := a.Svc.Cache.Summary(); return s != nil && s.HourCount == 24 })
}

func TestCoreDownGives503AndServiceSurvives(t *testing.T) {
	a := startAgent(t, closedAddress(t), func(o *service.Options) { o.WarmUp = true; o.WarmUpWait = 20 * time.Millisecond })
	r := ask(t, a.URL, sampleAsk, -1)
	if r.Status != 503 || !strings.Contains(r.Body["hata"].(obj)["mesaj"].(string), "Çekirdek servisine ulaşılamıyor") {
		t.Fatalf("%d %s", r.Status, r.Raw)
	}
	failed := false
	for _, s := range list(r.Body["adimlar"]) {
		m := s.(obj)
		failed = failed || (m["durum"] == "hata" && m["hata_turu"] == "baglanti")
	}
	if !failed {
		t.Fatalf("a failed 'baglanti' step is expected: %v", r.Body["adimlar"])
	}
	if h := call(t, a.URL, "/health", reqOpt{}); h.Status != 200 || h.Body["cekirdek"] != "erisilemiyor" {
		t.Fatalf("health = %s", h.Raw)
	}
	if ask(t, a.URL, sampleAsk, -1).Status != 503 {
		t.Fatal("second request must also be answered")
	}
}

func TestCoreTimeoutGives503(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, func(o *service.Options) { o.CoreTimeout = 100 * time.Millisecond })
	core.SetDelay(400 * time.Millisecond)
	r := ask(t, a.URL, sampleAsk, -1)
	if r.Status != 503 {
		t.Fatalf("status %d", r.Status)
	}
	timedOut := false
	for _, s := range list(r.Body["adimlar"]) {
		timedOut = timedOut || s.(obj)["hata_turu"] == "zaman_asimi"
	}
	if !timedOut {
		t.Fatalf("steps = %v", r.Body["adimlar"])
	}
	core.SetDelay(0)
}

func TestCoreNonJSONAnswerGives502(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	core.Break("/ic/rota")
	r := ask(t, a.URL, sampleAsk, -1)
	if r.Status != 502 {
		t.Fatalf("status %d: %s", r.Status, r.Raw)
	}
	bad := false
	for _, s := range list(r.Body["adimlar"]) {
		bad = bad || s.(obj)["hata_turu"] == "bozuk_cevap"
	}
	if !bad {
		t.Fatal("bozuk_cevap step expected")
	}
	core.Unbreak()
	if ask(t, a.URL, sampleAsk, -1).Status != 200 {
		t.Fatal("must recover once the core answers again")
	}
}

func TestWrongKeyAtCoreGives502(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, func(o *service.Options) { o.Key = "baska-anahtar" })
	r := call(t, a.URL, "/sor", reqOpt{Method: "POST", Key: "baska-anahtar", JSON: obj{"soru": sampleAsk}})
	if r.Status != 502 || !strings.Contains(r.Body["hata"].(obj)["mesaj"].(string), "SERVIS_ANAHTARI iki serviste aynı") {
		t.Fatalf("%d %s", r.Status, r.Raw)
	}
	if !strings.Contains(r.Raw, `"hata_turu":"yetki"`) {
		t.Fatal("yetki step expected")
	}
}

func TestRecoveryAfterOutageLeavesNoTempFiles(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	askHour(t, a.URL, 10)
	first := a.Svc.Cache
	foundFirst, _ := first.Find(10)
	core.SetWeatherOutage(true)
	for _, h := range []int{10, 10, 11} {
		if r := askHour(t, a.URL, h); !strings.HasPrefix(r.Body["hava_verisi"].(string), "son bilinen") {
			t.Fatalf("hour %d label %v", h, r.Body["hava_verisi"])
		}
	}
	core.SetWeatherOutage(false)
	time.Sleep(5 * time.Millisecond)
	if r := askHour(t, a.URL, 10); r.Body["hava_verisi"] != "güncel" {
		t.Fatalf("label = %v", r.Body["hava_verisi"])
	}
	if now, _ := a.Svc.Cache.Find(10); now.Taken <= foundFirst.Taken {
		t.Fatalf("cache not refreshed: %s <= %s", now.Taken, foundFirst.Taken)
	}
	entries, _ := os.ReadDir(a.DataDir)
	if len(entries) != 1 || entries[0].Name() != "son-hava.json" {
		t.Fatalf("data dir = %v", entries)
	}
}

func TestGracefulShutdown(t *testing.T) {
	core := newFakeCore(t, testKey)
	var lines []string
	svc := service.New(service.Options{
		Config:  service.Config{CoreURL: core.URL, Key: testKey, DataDir: t.TempDir(), CoreTimeout: time.Second},
		LogSink: func(l string) { lines = append(lines, l) },
	})
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- svc.Serve(ctx, ln) }()
	base := "http://" + ln.Addr().String()
	waitUntil(t, "server", func() bool { return call(t, base, "/health", reqOpt{}).Status == 200 })
	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("Serve returned %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("shutdown timed out")
	}
	if !anyLineContains(lines, "kapaniyor") {
		t.Fatal("shutdown must be logged")
	}
}
