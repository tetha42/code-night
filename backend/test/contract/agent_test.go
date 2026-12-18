//go:build contract

package contract_test

import (
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

const sampleQuestion = "Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider, hangi yoldan?"

var (
	agentProbeOnce sync.Once
	agentUp        bool
)

// requireAgent skips the test when the agent service is unreachable.
func requireAgent(t *testing.T) {
	t.Helper()
	agentProbeOnce.Do(func() {
		c := &http.Client{Timeout: 2 * time.Second}
		res, err := c.Get(agentURL + "/health")
		if err == nil {
			res.Body.Close()
			agentUp = res.StatusCode == 200
		}
	})
	if !agentUp {
		t.Skipf("agent service not reachable at %s", agentURL)
	}
}

func agentGet(t testing.TB, path string, o ...requestOption) *response {
	return get(t, path, append([]requestOption{withBase(agentURL)}, o...)...)
}

// ask posts a question to the agent with the shared key.
func ask(t testing.TB, question string, hour any) *response {
	body := map[string]any{"soru": question}
	if hour != nil {
		body["saat"] = hour
	}
	return post(t, "/sor", body, withBase(agentURL), withKey(serviceKey))
}

func askOK(t testing.TB, question string, hour any) any {
	t.Helper()
	r := ask(t, question, hour)
	wantStatus(t, r, 200)
	return r.JSON()
}

func hasReason(t testing.TB, v any, prefix, contains string) bool {
	for _, g := range list(t, path(v, "gerekce"), "gerekce") {
		if strings.HasPrefix(text(g), prefix) && strings.Contains(text(g), contains) {
			return true
		}
	}
	return false
}

func TestAgentHealth(t *testing.T) {
	requireAgent(t)
	r := agentGet(t, "/health")
	wantStatus(t, r, 200)
	b := r.JSON()
	if path(b, "ok") != true || path(b, "servis") != "ajan" || path(b, "cekirdek") != "erisilebilir" {
		t.Fatalf("health = %s", r.Body)
	}
	if _, ok := object(t, b, "health")["yapay_zeka"]; !ok {
		t.Fatalf("health lacks yapay_zeka")
	}
}

func TestAgentRequiresKey(t *testing.T) {
	requireAgent(t)
	body := map[string]any{"soru": sampleQuestion}
	wantError(t, post(t, "/sor", body, withBase(agentURL)), 401)
	wrong := post(t, "/sor", body, withBase(agentURL), withKey("yanlis"))
	wantError(t, wrong, 401)
	if !strings.Contains(errorMessage(wrong), "X-Servis-Anahtari") {
		t.Fatalf("401 message = %q", errorMessage(wrong))
	}
	wantError(t, agentGet(t, "/adimlar"), 401)
}

func TestAgentSampleQuestion(t *testing.T) {
	requireAgent(t)
	r := askOK(t, sampleQuestion, nil)
	hasKeys(t, r, "answer", "soru", "cevap", "rota", "gerekce", "hava_verisi")
	if path(r, "soru") != sampleQuestion {
		t.Fatalf("soru echo = %v", path(r, "soru"))
	}
	if !strings.HasPrefix(text(path(r, "cevap")), "Mutki, 17 birim maliyetle ulaşılır") {
		t.Fatalf("cevap = %q", path(r, "cevap"))
	}
	equalJSON(t, path(r, "rota"), `["Y18","Y17"]`, "rota")
	if len(list(t, path(r, "gerekce"), "gerekce")) < 2 {
		t.Fatalf("gerekce too short")
	}
	if path(r, "hava_verisi") != "güncel" || path(r, "niyet") != "rota" || path(r, "gerekce_yazari") != "sablon" {
		t.Fatalf("meta = %v / %v / %v", path(r, "hava_verisi"), path(r, "niyet"), path(r, "gerekce_yazari"))
	}
	equalJSON(t, path(r, "cozumleme", "kaynak"), `{"id":"K06","ad":"Taşlıyamaç"}`, "cozumleme.kaynak")
	if path(r, "cozumleme", "yontem") != "kural" {
		t.Fatalf("yontem = %v", path(r, "cozumleme", "yontem"))
	}
	// Numbers come from the engine: same as the core's own computation.
	engine := getOK(t, routeQuery("K06", "4x4", 10))
	if path(r, "sonuc", "maliyet") != path(engine, "maliyet") || path(r, "sonuc", "toplam_km") != path(engine, "toplam_km") {
		t.Fatalf("agent numbers differ from engine: %v vs %v", path(r, "sonuc"), engine)
	}
	equalJSONValue(t, path(r, "rota"), path(engine, "yollar"), "rota vs engine")
}

func TestAgentUsesBodyHourWhenQuestionHasNone(t *testing.T) {
	requireAgent(t)
	r := askOK(t, "Sarıçiçek'ten ambulans hangi hastaneye gider?", 10)
	if num(path(r, "cozumleme", "saat")) != 10 {
		t.Fatalf("saat = %v", path(r, "cozumleme", "saat"))
	}
	equalJSON(t, path(r, "rota"), `["Y19","Y18","Y17"]`, "rota")
	found := false
	for _, v := range list(t, path(r, "cozumleme", "varsayimlar"), "varsayimlar") {
		found = found || strings.Contains(text(v), "10:00")
	}
	if !found {
		t.Fatalf("assumption about 10:00 missing: %v", path(r, "cozumleme", "varsayimlar"))
	}
	if !hasReason(t, r, "Varsayım:", "") {
		t.Fatalf("gerekce lacks a Varsayım line")
	}
}

func TestAgentUnreachableAnswer(t *testing.T) {
	requireAgent(t)
	r := askOK(t, "Çatakbaşı'ndan saat 7'de ambulans hangi hastaneye gider?", nil)
	if !strings.HasPrefix(text(path(r, "cevap")), "ULAŞILAMAZ") || path(r, "sonuc", "ulasilabilir") != false {
		t.Fatalf("answer = %v", path(r, "cevap"))
	}
	equalJSON(t, path(r, "rota"), `[]`, "rota")
	if !hasReason(t, r, "Y12", "elle kapatıldı") {
		t.Fatalf("no reason naming the manually closed Y12: %v", path(r, "gerekce"))
	}
}

func TestAgentOtherIntents(t *testing.T) {
	requireAgent(t)
	closed := askOK(t, "Saat 7'de hangi yollar kapalı?", nil)
	n := itoaF(path(closed, "sonuc", "sayilar", "kapali"))
	if path(closed, "niyet") != "kapali_yollar" || !strings.Contains(text(path(closed, "cevap")), n+" yol kapalı") {
		t.Fatalf("closed roads answer = %v", path(closed, "cevap"))
	}
	status := askOK(t, "Y12 saat 5'te açık mı?", nil)
	if path(status, "niyet") != "yol_durumu" || !strings.Contains(text(path(status, "cevap")), "KAPALI") {
		t.Fatalf("road status answer = %v", path(status, "cevap"))
	}
	villages := askOK(t, "Saat 10'da standart araçla hangi köyler hastaneye ulaşamıyor?", nil)
	if path(villages, "niyet") != "ulasilamayan_koyler" {
		t.Fatalf("niyet = %v", path(villages, "niyet"))
	}
	equalJSON(t, path(villages, "sonuc", "ulasilamayan"), `["K03","K04","K08","K10","K12","K15","K16"]`, "ulasilamayan")
}

func TestAgentUnderstandsNothing(t *testing.T) {
	requireAgent(t)
	r := ask(t, "Bugün hava nasıl, kahve içelim mi?", nil)
	wantStatus(t, r, 200)
	b := r.JSON()
	equalJSON(t, []any{path(b, "rota"), path(b, "gerekce")}, `[[],[]]`, "rota/gerekce")
	if path(b, "niyet") != "anlasilamadi" || !strings.Contains(text(path(b, "cevap")), "Örnek:") ||
		!strings.HasPrefix(text(path(b, "hava_verisi")), "kullanılmadı") {
		t.Fatalf("answer = %s", r.Body)
	}
}

func TestAgentBodyValidation(t *testing.T) {
	requireAgent(t)
	raw := func(s string) *response {
		return send(t, "POST", "/sor", withBase(agentURL), withKey(serviceKey), withRaw(s))
	}
	bad := raw("{soru:")
	wantError(t, bad, 400)
	if !strings.Contains(errorMessage(bad), "JSON") {
		t.Fatalf("message = %q", errorMessage(bad))
	}
	wantError(t, raw("{}"), 400)
	wantError(t, raw(`{"soru":"  "}`), 400)
	wantError(t, raw("[]"), 400)
	wantError(t, ask(t, sampleQuestion, 25), 400)
	wantError(t, ask(t, strings.Repeat("x", 501), nil), 400)
	wantStatus(t, ask(t, sampleQuestion, "10:00"), 200)
}

func TestAgentHTTPDetails(t *testing.T) {
	requireAgent(t)
	wantError(t, agentGet(t, "/sor", withKey(serviceKey)), 405)
	wantError(t, agentGet(t, "/yok"), 404)
	o := send(t, "OPTIONS", "/sor", withBase(agentURL))
	wantStatus(t, o, 204)
	if o.Header.Get("Access-Control-Allow-Origin") != "*" ||
		!strings.Contains(o.Header.Get("Access-Control-Allow-Headers"), "X-Servis-Anahtari") {
		t.Fatalf("CORS headers = %v", o.Header)
	}
}

func TestAgentStepLog(t *testing.T) {
	requireAgent(t)
	r := askOK(t, sampleQuestion, nil)
	steps := list(t, path(r, "adimlar"), "adimlar")
	names := field(t, steps, "ad")
	want := []string{"soru_alindi", "cozumleme", "arac:hava_getir", "arac:rota_hesapla", "gerekce_yazimi", "sayi_denetimi", "cevap"}
	last := -1
	for _, w := range want {
		at := indexOf(names, w)
		if at <= last {
			t.Fatalf("step %q out of order in %v", w, names)
		}
		last = at
	}
	for i, s := range steps {
		hasKeys(t, s, "adim", "sira", "ad", "sure_ms")
		if int(num(path(s, "sira"))) != i+1 {
			t.Fatalf("step %d has sira %v", i, path(s, "sira"))
		}
	}
	listed := agentGet(t, "/adimlar?son=500", withKey(serviceKey))
	wantStatus(t, listed, 200)
	count := 0
	for _, s := range list(t, path(listed.JSON(), "adimlar"), "adimlar") {
		if path(s, "izleme") == path(r, "izleme") {
			count++
		}
	}
	if count != len(steps) {
		t.Fatalf("/adimlar has %d steps for the trace, answer has %d", count, len(steps))
	}
	wantError(t, agentGet(t, "/adimlar?son=0", withKey(serviceKey)), 400)
	if strings.Contains(listed.Text(), serviceKey) {
		t.Fatalf("service key leaked into /adimlar")
	}
}

func indexOf(list []string, want string) int {
	for i, v := range list {
		if v == want {
			return i
		}
	}
	return -1
}

func TestAgentKeyNeverLogged(t *testing.T) {
	requireAgent(t)
	askOK(t, serviceKey+" Taşlıyamaç'tan saat 10", nil)
	r := agentGet(t, "/adimlar?son=500", withKey(serviceKey))
	wantStatus(t, r, 200)
	if strings.Contains(r.Text(), serviceKey) {
		t.Fatalf("service key found in step log")
	}
}

func TestAgentConcurrentQuestionsDoNotMix(t *testing.T) {
	requireAgent(t)
	questions := []string{"Taşlıyamaç'tan saat 10", "Sarıçiçek'ten saat 10", "Çatakbaşı'ndan saat 7", "Saat 7'de hangi yollar kapalı?"}
	answers := make([]any, len(questions))
	var wg sync.WaitGroup
	for i, q := range questions {
		wg.Add(1)
		go func() {
			defer wg.Done()
			answers[i] = askOK(t, q, nil)
		}()
	}
	wg.Wait()
	seen := map[string]bool{}
	for _, a := range answers {
		seen[text(path(a, "izleme"))] = true
		for i, s := range list(t, path(a, "adimlar"), "adimlar") {
			if int(num(path(s, "sira"))) != i+1 {
				t.Fatalf("trace steps interleaved: %v", path(a, "adimlar"))
			}
		}
	}
	if len(seen) != len(questions) {
		t.Fatalf("trace ids not unique: %v", seen)
	}
	equalJSON(t, path(answers[0], "rota"), `["Y18","Y17"]`, "rota 0")
	equalJSON(t, path(answers[1], "rota"), `["Y19","Y18","Y17"]`, "rota 1")
}

func TestAgentTraceHeader(t *testing.T) {
	requireAgent(t)
	r := post(t, "/sor", map[string]any{"soru": sampleQuestion}, withBase(agentURL), withKey(serviceKey), withHeader("X-Izleme", "deneme-42"))
	wantStatus(t, r, 200)
	if path(r.JSON(), "izleme") != "deneme-42" {
		t.Fatalf("izleme = %v", path(r.JSON(), "izleme"))
	}
}

func TestEndToEndThroughCoreProxy(t *testing.T) {
	requireAgent(t)
	ask := func(q string) any {
		r := post(t, "/api/ajan/sor", map[string]any{"soru": q})
		wantStatus(t, r, 200)
		return r.JSON()
	}
	r := ask(sampleQuestion)
	equalJSON(t, path(r, "rota"), `["Y18","Y17"]`, "rota")
	if num(path(r, "sonuc", "maliyet")) != 17 || path(r, "hava_verisi") != "güncel" {
		t.Fatalf("e2e = %v", r)
	}
	b := ask("Sarıçiçek'ten saat 10'da ambulans")
	equalJSON(t, path(b, "rota"), `["Y19","Y18","Y17"]`, "K08 rota")
	if !hasReason(t, b, "Y20", "riskli") {
		t.Fatalf("no riskli Y20 reason: %v", path(b, "gerekce"))
	}
	c := ask("Çatakbaşı'ndan saat 7'de ambulans")
	if !strings.HasPrefix(text(path(c, "cevap")), "ULAŞILAMAZ") || !hasReason(t, c, "Y12", "elle kapatıldı") {
		t.Fatalf("K03 answer = %v", path(c, "cevap"))
	}
}

func TestEndToEndWeatherFaultUsesLastKnownData(t *testing.T) {
	requireAgent(t)
	post(t, "/api/ajan/sor", map[string]any{"soru": sampleQuestion}) // fill the cache
	t.Cleanup(func() { post(t, "/api/ajan/ariza", map[string]any{"hava": false}) })
	on := post(t, "/api/ajan/ariza", map[string]any{"hava": true})
	wantStatus(t, on, 200)
	if path(on.JSON(), "hava") != true {
		t.Fatalf("fault flag = %s", on.Body)
	}
	r := post(t, "/api/ajan/sor", map[string]any{"soru": sampleQuestion})
	wantStatus(t, r, 200)
	if !strings.HasPrefix(text(path(r.JSON(), "hava_verisi")), "son bilinen (10:00 verisi") {
		t.Fatalf("hava_verisi = %v", path(r.JSON(), "hava_verisi"))
	}
	equalJSON(t, path(r.JSON(), "rota"), `["Y18","Y17"]`, "rota")
}

func TestEndToEndStatusAndStepsProxies(t *testing.T) {
	requireAgent(t)
	d := get(t, "/api/ajan/durum")
	wantStatus(t, d, 200)
	if path(d.JSON(), "servis") != "ajan" || path(d.JSON(), "cekirdek") != "erisilebilir" {
		t.Fatalf("durum = %s", d.Body)
	}
	for i := 0; i < 5; i++ {
		askOK(t, sampleQuestion, nil)
	}
	a := get(t, "/api/ajan/adimlar?son=5")
	wantStatus(t, a, 200)
	if n := len(list(t, path(a.JSON(), "adimlar"), "adimlar")); n != 5 {
		t.Fatalf("adimlar = %d, want 5", n)
	}
}
