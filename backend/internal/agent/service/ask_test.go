package service_test

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func routeOf(r reply) []string { return strs(r.Body["rota"]) }

func TestHealthIsOpenAndReportsState(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	r := call(t, a.URL, "/health", reqOpt{})
	if r.Status != 200 || r.Body["ok"] != true || r.Body["servis"] != "ajan" ||
		r.Body["cekirdek"] != "erisilebilir" || r.Body["yapay_zeka"] != "kapali" {
		t.Fatalf("health = %d %s", r.Status, r.Raw)
	}
	if _, has := r.Body["model"]; has {
		t.Fatal("model must be absent while the AI is off")
	}
}

func TestAskRequiresServiceKey(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	for name, key := range map[string]string{"none": "", "wrong": "yanlis"} {
		r := call(t, a.URL, "/sor", reqOpt{Method: "POST", Key: key, JSON: obj{"soru": sampleAsk}})
		if r.Status != 401 {
			t.Fatalf("%s key: status %d", name, r.Status)
		}
		if !strings.Contains(r.Body["hata"].(obj)["mesaj"].(string), "X-Servis-Anahtari") {
			t.Fatalf("message must name the header: %s", r.Raw)
		}
	}
	if call(t, a.URL, "/adimlar", reqOpt{}).Status != 401 {
		t.Fatal("/adimlar must require the key")
	}
}

func TestAgentSendsKeyOnEveryCoreCall(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	ask(t, a.URL, sampleAsk, -1)
	n := 0
	for _, r := range core.Requests {
		if strings.HasPrefix(r.Path, "/ic/") {
			n++
			if r.Key != testKey {
				t.Fatalf("%s sent key %q", r.Path, r.Key)
			}
		}
	}
	if n < 2 {
		t.Fatalf("expected at least 2 core calls, got %d", n)
	}
}

func TestSampleQuestionAcceptance(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	r := ask(t, a.URL, sampleAsk, -1)
	if r.Status != 200 {
		t.Fatalf("status %d: %s", r.Status, r.Raw)
	}
	for _, field := range []string{"soru", "cevap", "rota", "gerekce", "hava_verisi"} {
		if _, ok := r.Body[field]; !ok {
			t.Fatalf("missing %s", field)
		}
	}
	if r.Body["soru"] != sampleAsk || !strings.HasPrefix(r.Body["cevap"].(string), "Mutki, 17 birim maliyetle ulaşılır") {
		t.Fatalf("answer = %v", r.Body["cevap"])
	}
	if !reflect.DeepEqual(routeOf(r), []string{"Y18", "Y17"}) {
		t.Fatalf("route = %v", routeOf(r))
	}
	if len(list(r.Body["gerekce"])) < 2 || r.Body["hava_verisi"] != "güncel" {
		t.Fatalf("gerekce/hava: %s", r.Raw)
	}
	if r.Body["niyet"] != "rota" || r.Body["gerekce_yazari"] != "sablon" {
		t.Fatalf("niyet/yazar: %v %v", r.Body["niyet"], r.Body["gerekce_yazari"])
	}
	c := r.Body["cozumleme"].(obj)
	if !reflect.DeepEqual(c["kaynak"], obj{"id": "K06", "ad": "Taşlıyamaç"}) || c["yontem"] != "kural" {
		t.Fatalf("cozumleme = %v", c)
	}
	// numbers come from the engine: same input to the core gives the same numbers
	motor, _ := core.route(obj{"kaynak": "K06", "arac": "4x4", "saat": 10.0}, nil, false)
	want := motor.(obj)
	sonuc := r.Body["sonuc"].(obj)
	if sonuc["maliyet"] != want["maliyet"] || sonuc["toplam_km"] != want["toplam_km"] {
		t.Fatalf("sonuc %v != engine %v/%v", sonuc, want["maliyet"], want["toplam_km"])
	}
}

func TestWeatherIsFetchedSeparatelyAndSentInTheBody(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	ask(t, a.URL, sampleAsk, -1)
	if n := len(core.Calls("/ic/hava")); n != 1 {
		t.Fatalf("weather calls = %d", n)
	}
	route := core.Calls("/ic/rota")[0].Body
	if route["kaynak"] != "K06" || route["arac"] != "4x4" || route["saat"] != 10.0 {
		t.Fatalf("route body = %v", route)
	}
	records := list(route["hava"])
	if len(records) != 7 {
		t.Fatalf("hava records = %d", len(records))
	}
	for _, rec := range records {
		keys := []string{}
		for k := range rec.(obj) {
			keys = append(keys, k)
		}
		if len(keys) != 4 {
			t.Fatalf("record keys = %v (hour/time fields must be stripped)", keys)
		}
	}
}

func TestHourFromBodyIsUsedAndStatedAsAssumption(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	r := ask(t, a.URL, "Sarıçiçek'ten ambulans hangi hastaneye gider?", 10)
	if got := routeOf(r); !reflect.DeepEqual(got, []string{"Y19", "Y18", "Y17"}) {
		t.Fatalf("route = %v", got)
	}
	if r.Body["cozumleme"].(obj)["saat"] != 10.0 {
		t.Fatalf("hour = %v", r.Body["cozumleme"])
	}
	found := false
	for _, v := range strs(r.Body["cozumleme"].(obj)["varsayimlar"]) {
		found = found || strings.Contains(v, "10:00")
	}
	if !found {
		t.Fatalf("assumption missing: %s", r.Raw)
	}
	assumed := false
	for _, g := range strs(r.Body["gerekce"]) {
		assumed = assumed || strings.HasPrefix(g, "Varsayım:")
	}
	if !assumed {
		t.Fatalf("no Varsayım line: %v", r.Body["gerekce"])
	}
}

func TestUnreachableExplainsBlockingRoads(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	r := ask(t, a.URL, "Çatakbaşı'ndan saat 7'de ambulans hangi hastaneye gider?", -1)
	if !strings.HasPrefix(r.Body["cevap"].(string), "ULAŞILAMAZ") || len(routeOf(r)) != 0 {
		t.Fatalf("answer = %v route = %v", r.Body["cevap"], routeOf(r))
	}
	if r.Body["sonuc"].(obj)["ulasilabilir"] != false {
		t.Fatalf("sonuc = %v", r.Body["sonuc"])
	}
	ok := false
	for _, g := range strs(r.Body["gerekce"]) {
		ok = ok || (strings.HasPrefix(g, "Y12") && strings.Contains(g, "elle kapatıldı"))
	}
	if !ok {
		t.Fatalf("expected a Y12 'elle kapatıldı' line: %v", r.Body["gerekce"])
	}
}

func TestOtherIntents(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)

	closed := ask(t, a.URL, "Saat 7'de hangi yollar kapalı?", -1)
	if closed.Body["niyet"] != "kapali_yollar" {
		t.Fatalf("intent = %v", closed.Body["niyet"])
	}
	counts := closed.Body["sonuc"].(obj)["sayilar"].(obj)
	if !strings.Contains(closed.Body["cevap"].(string), fmt.Sprintf("%v yol kapalı", counts["kapali"])) {
		t.Fatalf("answer %q vs counts %v", closed.Body["cevap"], counts)
	}

	road := ask(t, a.URL, "Y12 saat 5'te açık mı?", -1)
	if road.Body["niyet"] != "yol_durumu" || !strings.Contains(road.Body["cevap"].(string), "KAPALI") {
		t.Fatalf("road status = %v / %v", road.Body["niyet"], road.Body["cevap"])
	}

	villages := ask(t, a.URL, "Saat 10'da standart araçla hangi köyler hastaneye ulaşamıyor?", -1)
	if villages.Body["niyet"] != "ulasilamayan_koyler" {
		t.Fatalf("intent = %v", villages.Body["niyet"])
	}
	want := []string{"K03", "K04", "K08", "K10", "K12", "K15", "K16"}
	if got := strs(villages.Body["sonuc"].(obj)["ulasilamayan"]); !reflect.DeepEqual(got, want) {
		t.Fatalf("unreachable villages = %v, want %v", got, want)
	}
}

func TestUnclearQuestionNeverCallsTheEngine(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	r := ask(t, a.URL, "Bugün hava nasıl, kahve içelim mi?", -1)
	if r.Status != 200 || r.Body["niyet"] != "anlasilamadi" {
		t.Fatalf("%d %s", r.Status, r.Raw)
	}
	if len(routeOf(r)) != 0 || len(list(r.Body["gerekce"])) != 0 {
		t.Fatalf("route/gerekce must be empty: %s", r.Raw)
	}
	if !strings.Contains(r.Body["cevap"].(string), "Örnek:") || !strings.HasPrefix(r.Body["hava_verisi"].(string), "kullanılmadı") {
		t.Fatalf("help text/hava: %s", r.Raw)
	}
	if len(core.Calls("/ic/rota"))+len(core.Calls("/ic/hava"))+len(core.Calls("/ic/risk")) != 0 {
		t.Fatal("engine must not be called")
	}
	if r.Body["sonuc"] != nil || r.Body["hava_durumu"] != nil {
		t.Fatalf("sonuc/hava_durumu must be null: %s", r.Raw)
	}
}

func TestRequestValidation(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	post := func(o reqOpt) reply {
		o.Method, o.Key = "POST", testKey
		return call(t, a.URL, "/sor", o)
	}
	cases := map[string]reply{
		"bad json":   post(reqOpt{Raw: "{soru:"}),
		"no soru":    post(reqOpt{JSON: obj{}}),
		"blank soru": post(reqOpt{JSON: obj{"soru": "  "}}),
		"array":      post(reqOpt{Raw: "[]"}),
		"hour 25":    post(reqOpt{JSON: obj{"soru": sampleAsk, "saat": 25}}),
		"too long":   post(reqOpt{JSON: obj{"soru": strings.Repeat("x", 501)}}),
		"hour text":  post(reqOpt{JSON: obj{"soru": sampleAsk, "saat": "abc"}}),
	}
	for name, r := range cases {
		if r.Status != 400 {
			t.Errorf("%s: status %d (%s)", name, r.Status, r.Raw)
		}
		h, ok := r.Body["hata"].(obj)
		if !ok || h["kod"] != 400.0 || h["mesaj"] == "" {
			t.Errorf("%s: error body %s", name, r.Raw)
		}
	}
	if m := cases["bad json"].Body["hata"].(obj)["mesaj"].(string); !strings.Contains(m, "JSON") {
		t.Errorf("bad json message: %s", m)
	}
	if got := post(reqOpt{JSON: obj{"soru": sampleAsk, "saat": "10:00"}}); got.Status != 200 {
		t.Errorf(`"10:00" must be accepted: %d`, got.Status)
	}
	big := post(reqOpt{Raw: `{"soru":"` + strings.Repeat("a", 17*1024) + `"}`})
	if big.Status != 413 {
		t.Errorf("oversize body: %d", big.Status)
	}
}

func TestMethodsPathsAndCORS(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	if call(t, a.URL, "/sor", reqOpt{Key: testKey}).Status != 405 {
		t.Error("GET /sor must be 405")
	}
	if call(t, a.URL, "/health", reqOpt{Method: "POST"}).Status != 405 {
		t.Error("POST /health must be 405")
	}
	if nf := call(t, a.URL, "/yok", reqOpt{}); nf.Status != 404 || !strings.Contains(nf.Raw, "Uçlar:") {
		t.Errorf("404 body: %d %s", nf.Status, nf.Raw)
	}
	o := call(t, a.URL, "/sor", reqOpt{Method: "OPTIONS"})
	if o.Status != 204 || o.Headers.Get("Access-Control-Allow-Origin") != "*" ||
		!strings.Contains(o.Headers.Get("Access-Control-Allow-Headers"), "X-Servis-Anahtari") {
		t.Errorf("OPTIONS: %d %v", o.Status, o.Headers)
	}
	idx := call(t, a.URL, "/", reqOpt{})
	if idx.Status != 200 || idx.Body["servis"] != "Kış Kalkanı karar ajanı" {
		t.Errorf("index: %s", idx.Raw)
	}
	if idx.Headers.Get("Cache-Control") != "no-store" {
		t.Error("answers must be Cache-Control: no-store")
	}
}
