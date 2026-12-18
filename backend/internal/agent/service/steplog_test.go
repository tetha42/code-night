package service_test

import (
	"encoding/json"
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/tetha42/code-night/backend/internal/agent/service"
)

func TestStepLog(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	before := len(a.Lines())
	r := ask(t, a.URL, sampleAsk, -1)
	id := r.Body["izleme"].(string)

	var mine []obj
	for _, l := range a.Lines()[before:] {
		var rec obj
		if err := json.Unmarshal([]byte(l), &rec); err != nil {
			t.Fatalf("log line is not JSON: %q", l)
		}
		if rec["izleme"] == id {
			mine = append(mine, rec)
		}
	}
	var names []string
	for i, rec := range mine {
		names = append(names, rec["ad"].(string))
		for _, f := range []string{"zaman", "izleme", "sira", "ad", "sure_ms"} {
			if _, ok := rec[f]; !ok {
				t.Errorf("%v lacks %s", rec["ad"], f)
			}
		}
		if rec["sira"] != float64(i+1) {
			t.Errorf("sequence of %v = %v", rec["ad"], rec["sira"])
		}
	}
	last := -1
	for _, want := range []string{"soru_alindi", "cozumleme", "arac:hava_getir", "arac:rota_hesapla", "gerekce_yazimi", "sayi_denetimi", "cevap"} {
		pos := -1
		for i, n := range names {
			if n == want {
				pos = i
			}
		}
		if pos <= last {
			t.Fatalf("step %q out of order in %v", want, names)
		}
		last = pos
	}
	if !reflect.DeepEqual(stepNames(r), names) {
		t.Fatalf("answer steps %v != log %v", stepNames(r), names)
	}
	if findStep(t, r, "soru_alindi")["soru"] != sampleAsk {
		t.Error("question must be logged")
	}
	routeStep := findStep(t, r, "arac:rota_hesapla")
	if !reflect.DeepEqual(strs(routeStep["ozet"].(obj)["yollar"]), []string{"Y18", "Y17"}) || routeStep["girdi"].(obj)["kaynak"] != "K06" {
		t.Errorf("route step = %v", routeStep)
	}
	list := call(t, a.URL, "/adimlar?son=500", reqOpt{Key: testKey})
	if list.Status != 200 || len(list.Body["adimlar"].([]any)) < len(names) {
		t.Fatalf("/adimlar: %d %s", list.Status, list.Raw[:min(200, len(list.Raw))])
	}
	for _, bad := range []string{"0", "501", "abc", "1.5", ""} {
		if s := call(t, a.URL, "/adimlar?son="+bad, reqOpt{Key: testKey}).Status; s != 400 {
			t.Errorf("son=%q → %d", bad, s)
		}
	}
}

func TestKeyIsNeverLogged(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	ask(t, a.URL, sampleAsk, -1)
	ask(t, a.URL, testKey+" Taşlıyamaç'tan saat 10", -1) // even if typed into the question
	for _, l := range a.Lines() {
		if strings.Contains(l, testKey) {
			t.Fatalf("key leaked: %.120s", l)
		}
	}
	if steps := call(t, a.URL, "/adimlar?son=500", reqOpt{Key: testKey}); strings.Contains(steps.Raw, testKey) {
		t.Fatal("key leaked in /adimlar")
	}
}

func TestStartupWarningOnlyForTheDevelopmentKey(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	if anyLineContains(a.Lines(), `"ad":"uyari"`) || !anyLineContains(a.Lines(), `"ad":"baslangic"`) {
		t.Fatalf("lines: %v", a.Lines())
	}
	dev := startAgent(t, core.URL, func(o *service.Options) { o.Key = "kis-kalkani-gelistirme-anahtari" })
	if !anyLineContains(dev.Lines(), `"ad":"uyari"`) {
		t.Fatal("development key must warn")
	}
}

func TestConcurrentQuestionsDoNotMix(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	questions := []string{"Taşlıyamaç'tan saat 10", "Sarıçiçek'ten saat 10", "Çatakbaşı'ndan saat 7", "Saat 7'de hangi yollar kapalı?"}
	replies := make([]reply, len(questions))
	var wg sync.WaitGroup
	for i, q := range questions {
		wg.Add(1)
		go func() { defer wg.Done(); replies[i] = ask(t, a.URL, q, -1) }()
	}
	wg.Wait()
	ids := map[string]bool{}
	for _, r := range replies {
		ids[r.Body["izleme"].(string)] = true
		for i, s := range list(r.Body["adimlar"]) {
			if s.(obj)["sira"] != float64(i+1) {
				t.Fatalf("sequence mixed up: %v", stepNames(r))
			}
		}
	}
	if len(ids) != len(questions) {
		t.Fatalf("trace ids not unique: %v", ids)
	}
	if !reflect.DeepEqual(routeOf(replies[0]), []string{"Y18", "Y17"}) ||
		!reflect.DeepEqual(routeOf(replies[1]), []string{"Y19", "Y18", "Y17"}) {
		t.Fatalf("routes mixed: %v / %v", routeOf(replies[0]), routeOf(replies[1]))
	}
}

func TestTraceIDHeader(t *testing.T) {
	core := newFakeCore(t, testKey)
	a := startAgent(t, core.URL, nil)
	r := call(t, a.URL, "/sor", reqOpt{Method: "POST", Key: testKey, JSON: obj{"soru": sampleAsk}, Header: map[string]string{"X-Izleme": "deneme-42"}})
	if r.Body["izleme"] != "deneme-42" {
		t.Fatalf("trace id = %v", r.Body["izleme"])
	}
}
