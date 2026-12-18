package service_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/tetha42/code-night/backend/internal/agent/llm"
	"github.com/tetha42/code-night/backend/internal/agent/service"
)

const (
	apiKey     = "sk-ant-test-0123456789abcdef"
	llmTimeout = 300 * time.Millisecond
)

// scripted is one fake Messages API answer.
type scripted struct {
	Status int
	Object obj    // JSON object the model "returns" as text
	Raw    string // raw HTTP body (wins)
	Stop   string
	Delay  time.Duration
}

type seenCall struct {
	Path    string
	Headers http.Header
	Body    obj
}

// fakeLLM is a fake Anthropic Messages API. Scripts are keyed by call kind:
// "interpret" or "rationale" (told apart by the system prompt).
type fakeLLM struct {
	*httptest.Server
	mu      sync.Mutex
	scripts map[string]func() scripted
	seen    []seenCall
}

func validInterpretation() scripted {
	return scripted{Object: obj{"niyet": "rota", "saat": 10, "kaynak_id": "K06", "arac": "4x4", "yol_id": ""}}
}

func validRationale() scripted {
	return scripted{Object: obj{
		"cevap":   "Mutki, 17 birim maliyetle ulaşılır. Ambulans Y18 ve Y17 üzerinden 17 km gider.",
		"gerekce": []string{"Y18 (Taşlıyamaç–Kayalıdere) açık, skor 2: stabilize yol ve kar.", "Y17 (Kayalıdere–Mutki) açık, skor 1."},
	}}
}

func newFakeLLM(t *testing.T) *fakeLLM {
	f := &fakeLLM{scripts: map[string]func() scripted{}}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		var body obj
		_ = json.Unmarshal(raw, &body)
		kind := "rationale"
		if strings.Contains(body["system"].(string), "soru çözümleyicisi") {
			kind = "interpret"
		}
		f.mu.Lock()
		f.seen = append(f.seen, seenCall{r.URL.Path, r.Header.Clone(), body})
		script, ok := f.scripts[kind]
		f.mu.Unlock()
		s := validInterpretation()
		if kind == "rationale" {
			s = validRationale()
		}
		if ok {
			s = script()
		}
		if s.Delay > 0 {
			select {
			case <-time.After(s.Delay):
			case <-r.Context().Done():
				return
			}
		}
		w.Header().Set("Content-Type", "application/json")
		switch {
		case s.Raw != "":
			w.WriteHeader(200)
			_, _ = w.Write([]byte(s.Raw))
		case s.Status != 0 && s.Status != 200:
			w.WriteHeader(s.Status)
			_, _ = w.Write([]byte(`{"type":"error","error":{"type":"api_error","message":"x"}}`))
		default:
			text, _ := json.Marshal(s.Object)
			stop := s.Stop
			if stop == "" {
				stop = "end_turn"
			}
			_ = json.NewEncoder(w).Encode(obj{
				"id": "msg_test", "type": "message", "role": "assistant", "model": "fake",
				"content":     []obj{{"type": "text", "text": string(text)}},
				"stop_reason": stop, "usage": obj{"input_tokens": 10, "output_tokens": 10},
			})
		}
	}))
	t.Cleanup(func() { f.Server.CloseClientConnections(); f.Server.Close() })
	return f
}

func (f *fakeLLM) Script(kind string, fn func() scripted) {
	f.mu.Lock()
	f.scripts[kind] = fn
	f.mu.Unlock()
}

func (f *fakeLLM) Calls() []seenCall {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]seenCall(nil), f.seen...)
}

func startLLMAgent(t *testing.T, core *fakeCore, api *fakeLLM, model string) *agent {
	return startAgent(t, core.URL, func(o *service.Options) {
		o.LLM = llm.Settings{Enabled: true, APIKey: apiKey, Model: orDefault(model), BaseURL: api.URL, Timeout: llmTimeout}
	})
}

func orDefault(m string) string {
	if m == "" {
		return llm.DefaultModel
	}
	return m
}

func setup(t *testing.T) (*fakeCore, *fakeLLM, *agent) {
	core, api := newFakeCore(t, testKey), newFakeLLM(t)
	return core, api, startLLMAgent(t, core, api, "")
}

func TestLLMOnHealthReportsModel(t *testing.T) {
	_, _, a := setup(t)
	h := call(t, a.URL, "/health", reqOpt{})
	if h.Body["yapay_zeka"] != "acik" || h.Body["model"] != llm.DefaultModel {
		t.Fatalf("health = %s", h.Raw)
	}
}

func TestLLMWritesButRouteStaysFromTheEngine(t *testing.T) {
	_, api, a := setup(t)
	api.Script("rationale", func() scripted { // the model even tries to invent a route
		s := validRationale()
		s.Object["rota"] = []string{"Y99"}
		return s
	})
	r := ask(t, a.URL, sampleAsk, -1)
	if r.Status != 200 || r.Body["cozumleme"].(obj)["yontem"] != "yapay_zeka" || r.Body["gerekce_yazari"] != "yapay_zeka" {
		t.Fatalf("%d %s", r.Status, r.Raw)
	}
	if r.Body["cevap"] != validRationale().Object["cevap"] {
		t.Fatalf("answer = %v", r.Body["cevap"])
	}
	if !reflect.DeepEqual(routeOf(r), []string{"Y18", "Y17"}) {
		t.Fatalf("route = %v", routeOf(r))
	}
	if !hasStep(r, "yz_cozumleme") || !hasStep(r, "yz_gerekce") || findStep(t, r, "sayi_denetimi")["ozet"].(obj)["gecerli"] != true {
		t.Fatalf("steps = %v", stepNames(r))
	}
}

func TestMessagesAPIRequestShape(t *testing.T) {
	_, api, a := setup(t)
	ask(t, a.URL, sampleAsk, -1)
	calls := api.Calls()
	if len(calls) != 2 {
		t.Fatalf("calls = %d", len(calls))
	}
	for _, c := range calls {
		if c.Path != "/v1/messages" || c.Headers.Get("x-api-key") != apiKey ||
			c.Headers.Get("anthropic-version") != llm.APIVersion || c.Headers.Get("anthropic-version") != "2026-10-21" {
			t.Fatalf("headers/path: %s %v", c.Path, c.Headers)
		}
		format := c.Body["output_config"].(obj)["format"].(obj)
		if c.Body["model"] != "claude-opus-5-5" || format["type"] != "json_schema" {
			t.Fatalf("body = %v", c.Body)
		}
		if _, has := c.Body["temperature"]; has {
			t.Fatal("temperature must not be sent")
		}
	}
	if !strings.Contains(calls[0].Body["messages"].([]any)[0].(obj)["content"].(string), "K06: Taşlıyamaç") {
		t.Error("interpretation prompt must carry the settlement list")
	}
	if !strings.Contains(calls[1].Body["messages"].([]any)[0].(obj)["content"].(string), `"maliyet":17`) {
		t.Error("rationale prompt must carry the raw engine data")
	}
}

func TestInterpretationDifferenceIsLogged(t *testing.T) {
	_, api, a := setup(t)
	api.Script("interpret", func() scripted {
		return scripted{Object: obj{"niyet": "rota", "saat": 10, "kaynak_id": "K07", "arac": "4x4", "yol_id": ""}}
	})
	api.Script("rationale", func() scripted { return scripted{Raw: "{}"} })
	r := ask(t, a.URL, sampleAsk, -1)
	if diff := findStep(t, r, "cozumleme_farki"); !reflect.DeepEqual(strs(diff["alanlar"]), []string{"kaynak"}) {
		t.Fatalf("diff = %v", diff)
	}
	if r.Body["cozumleme"].(obj)["kaynak"].(obj)["id"] != "K07" {
		t.Fatalf("source = %v", r.Body["cozumleme"])
	}
}

func TestInventedNumbersFallBackToTemplate(t *testing.T) {
	_, api, a := setup(t)
	api.Script("rationale", func() scripted {
		return scripted{Object: obj{"cevap": "Mutki, 13,7 birim maliyetle ulaşılır.", "gerekce": []string{"Y31 kapalı."}}}
	})
	r := ask(t, a.URL, sampleAsk, -1)
	if r.Body["gerekce_yazari"] != "sablon" || !strings.HasPrefix(r.Body["cevap"].(string), "Mutki, 17 birim maliyetle ulaşılır") {
		t.Fatalf("%v / %v", r.Body["gerekce_yazari"], r.Body["cevap"])
	}
	// the audit step is logged twice: once for the AI text (rejected) and once for the template
	var audits []obj
	for _, s := range list(r.Body["adimlar"]) {
		if s.(obj)["ad"] == "sayi_denetimi" {
			audits = append(audits, s.(obj))
		}
	}
	if len(audits) != 2 || audits[0]["ozet"].(obj)["gecerli"] != false {
		t.Fatalf("audits = %v", audits)
	}
	if back := findStep(t, r, "sablona_donuldu"); !reflect.DeepEqual(strs(back["yabanci"]), []string{"13,7", "Y31"}) {
		t.Fatalf("foreign values = %v", back["yabanci"])
	}
}

func TestInventedIdentifierIsRejected(t *testing.T) {
	_, api, a := setup(t)
	api.Script("interpret", func() scripted {
		return scripted{Object: obj{"niyet": "rota", "saat": 10, "kaynak_id": "K42", "arac": "4x4", "yol_id": ""}}
	})
	r := ask(t, a.URL, sampleAsk, -1)
	if r.Body["cozumleme"].(obj)["yontem"] != "kural" || !strings.Contains(findStep(t, r, "yz_cozumleme_reddedildi")["neden"].(string), "K42") {
		t.Fatalf("%s", r.Raw)
	}
	if !reflect.DeepEqual(routeOf(r), []string{"Y18", "Y17"}) {
		t.Fatalf("route = %v", routeOf(r))
	}
}

func TestBadModelOutputFallsBack(t *testing.T) {
	cases := []struct {
		name       string
		interpret  scripted
		rationale  scripted
		wantKind   string // hata_turu of yz_cozumleme (empty = skip)
		wantKindYG string // hata_turu of yz_gerekce
	}{
		{"not json", scripted{Raw: "bu json değil"}, scripted{Raw: `{"content":[{"type":"text","text":"yarım {\"cevap\": "}],"stop_reason":"end_turn"}`}, "bozuk_json", "bozuk_json"},
		{"http 500 and refusal", scripted{Status: 500}, scripted{Object: obj{"cevap": "x", "gerekce": []string{}}, Stop: "refusal"}, "http", "ret"},
		{"truncated", validInterpretation(), scripted{Object: obj{"cevap": "Mutki", "gerekce": []string{}}, Stop: "max_tokens"}, "", "kesik"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, api, a := setup(t)
			api.Script("interpret", func() scripted { return c.interpret })
			api.Script("rationale", func() scripted { return c.rationale })
			r := ask(t, a.URL, sampleAsk, -1)
			if r.Status != 200 || r.Body["gerekce_yazari"] != "sablon" || !reflect.DeepEqual(routeOf(r), []string{"Y18", "Y17"}) {
				t.Fatalf("%d %s", r.Status, r.Raw)
			}
			if c.wantKind != "" {
				if got := findStep(t, r, "yz_cozumleme")["hata_turu"]; got != c.wantKind {
					t.Errorf("yz_cozumleme hata_turu = %v, want %s", got, c.wantKind)
				}
				if r.Body["cozumleme"].(obj)["yontem"] != "kural" {
					t.Error("must fall back to the rule parser")
				}
			}
			if got := findStep(t, r, "yz_gerekce")["hata_turu"]; got != c.wantKindYG {
				t.Errorf("yz_gerekce hata_turu = %v, want %s", got, c.wantKindYG)
			}
		})
	}
}

func TestModelTimeoutFallsBackQuickly(t *testing.T) {
	_, api, a := setup(t)
	slow := func(s scripted) func() scripted { s.Delay = llmTimeout * 4; return func() scripted { return s } }
	api.Script("interpret", slow(validInterpretation()))
	api.Script("rationale", slow(validRationale()))
	start := time.Now()
	r := ask(t, a.URL, sampleAsk, -1)
	if r.Status != 200 || time.Since(start) > llmTimeout*4 {
		t.Fatalf("status %d after %v", r.Status, time.Since(start))
	}
	if findStep(t, r, "yz_cozumleme")["hata_turu"] != "zaman_asimi" || r.Body["gerekce_yazari"] != "sablon" ||
		!reflect.DeepEqual(routeOf(r), []string{"Y18", "Y17"}) {
		t.Fatalf("%s", r.Raw)
	}
}

func TestAPIKeyNeverLogged(t *testing.T) {
	_, _, a := setup(t)
	r := ask(t, a.URL, sampleAsk, -1)
	for _, l := range a.Lines() {
		if strings.Contains(l, apiKey) || strings.Contains(l, testKey) {
			t.Fatalf("secret leaked: %.150s", l)
		}
	}
	if strings.Contains(r.Raw, apiKey) {
		t.Fatal("secret in the answer")
	}
}

func TestModelCompletesWhatRulesCannotParse(t *testing.T) {
	_, _, a := setup(t)
	r := ask(t, a.URL, "Taşlıyamaç'ın oradan bi ambulans lazım, saat on civarı", -1)
	if r.Body["niyet"] != "rota" || r.Body["cozumleme"].(obj)["yontem"] != "yapay_zeka" {
		t.Fatalf("%s", r.Raw)
	}
	if findStep(t, r, "cozumleme")["ozet"].(obj)["niyet"] != "anlasilamadi" {
		t.Error("the rule parser should not have understood this")
	}
	if !reflect.DeepEqual(routeOf(r), []string{"Y18", "Y17"}) {
		t.Fatalf("route = %v", routeOf(r))
	}
}

func TestRulesWinWhenModelSaysUnclear(t *testing.T) {
	_, api, a := setup(t)
	api.Script("interpret", func() scripted {
		return scripted{Object: obj{"niyet": "anlasilamadi", "saat": -1, "kaynak_id": "", "arac": "", "yol_id": ""}}
	})
	r := ask(t, a.URL, sampleAsk, -1)
	if r.Body["cozumleme"].(obj)["yontem"] != "kural" || !hasStep(r, "yz_cozumleme_reddedildi") {
		t.Fatalf("%s", r.Raw)
	}
}

func TestWeatherLineIsAddedByTheAgentToModelText(t *testing.T) {
	core, _, a := setup(t)
	ask(t, a.URL, sampleAsk, -1)
	core.SetWeatherOutage(true)
	r := ask(t, a.URL, sampleAsk, -1)
	g := strs(r.Body["gerekce"])
	if r.Body["gerekce_yazari"] != "yapay_zeka" || !strings.HasPrefix(r.Body["hava_verisi"].(string), "son bilinen") ||
		!strings.Contains(g[len(g)-1], "son bilinen hava kaydıyla") {
		t.Fatalf("%s", r.Raw)
	}
}

func TestModelNameFromConfig(t *testing.T) {
	core, api := newFakeCore(t, testKey), newFakeLLM(t)
	a := startLLMAgent(t, core, api, "claude-haiku-5-5")
	ask(t, a.URL, sampleAsk, -1)
	for _, c := range api.Calls() {
		if c.Body["model"] != "claude-haiku-5-5" {
			t.Fatalf("model = %v", c.Body["model"])
		}
	}
	if call(t, a.URL, "/health", reqOpt{}).Body["model"] != "claude-haiku-5-5" {
		t.Fatal("health must report the configured model")
	}
}
