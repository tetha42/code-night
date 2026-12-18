package llm

import (
	"reflect"
	"testing"
	"time"
)

func env(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func TestSettingsFromEnv(t *testing.T) {
	if SettingsFromEnv(env(map[string]string{"ANTHROPIC_API_KEY": "  "})).Enabled {
		t.Error("blank key must disable the AI")
	}
	off := SettingsFromEnv(env(nil))
	if off.Model != DefaultModel || off.BaseURL != DefaultBaseURL || off.Timeout != 8*time.Second {
		t.Errorf("defaults = %+v", off)
	}
	s := SettingsFromEnv(env(map[string]string{
		"ANTHROPIC_API_KEY": "k", "AJAN_MODEL": "claude-haiku-5-5", "ANTHROPIC_BASE_URL": "http://x/", "AGENT_LLM_TIMEOUT_MS": "250",
	}))
	if !s.Enabled || s.Model != "claude-haiku-5-5" || s.BaseURL != "http://x" || s.Timeout != 250*time.Millisecond {
		t.Errorf("settings = %+v", s)
	}
	if got := SettingsFromEnv(env(map[string]string{"AGENT_MODEL": "new", "AJAN_MODEL": "old"})).Model; got != "new" {
		t.Errorf("AGENT_MODEL must win over the legacy name, got %s", got)
	}
}

func TestExtractJSON(t *testing.T) {
	for in, want := range map[string]map[string]any{
		"```json\n{\"a\":1}\n```": {"a": 1.0},
		"İşte: {\"a\":2} tamam":   {"a": 2.0},
		`{"a":3}`:                 {"a": 3.0},
	} {
		got, err := ExtractJSON(in)
		if err != nil || !reflect.DeepEqual(got, want) {
			t.Errorf("ExtractJSON(%q) = %v, %v", in, got, err)
		}
	}
	_, err := ExtractJSON("yok")
	if e, ok := err.(*Error); !ok || e.Kind() != KindBadJSON {
		t.Errorf("want bozuk_json, got %v", err)
	}
}

func TestEngineSummaryKeepsNumbersAndDropsBulk(t *testing.T) {
	out := EngineSummary("rota", map[string]any{
		"kaynak": map[string]any{"id": "K06"}, "maliyet": 17.0, "toplam_km": 17.0, "yollar": []any{"Y18"},
		"gerekce_verisi": map[string]any{
			"rota_yollari": []any{map[string]any{"id": "Y18", "baslangic": "K06", "bitis": "K07", "skor": 2.0, "hava": map[string]any{"kar_cm": 1.0}}},
			"engeller":     []any{},
		},
	}).(map[string]any)
	if out["maliyet"] != 17.0 {
		t.Errorf("cost changed: %v", out["maliyet"])
	}
	road := out["rota_yollari"].([]any)[0].(map[string]any)
	if road["uclar"] != "K06–K07" {
		t.Errorf("uclar = %v", road["uclar"])
	}
	if _, has := road["hava"]; has {
		t.Error("raw weather must be dropped")
	}
	if EngineSummary("rota", nil) != nil {
		t.Error("no engine → nil")
	}
}
