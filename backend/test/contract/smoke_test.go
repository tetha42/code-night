//go:build contract

package contract_test

import "testing"

// TestLegacyCISmoke mirrors the smoke steps of the legacy CI workflow.
func TestLegacyCISmoke(t *testing.T) {
	t.Run("GET /health", func(t *testing.T) {
		r := get(t, "/health")
		wantStatus(t, r, 200)
		if path(r.JSON(), "ok") != true {
			t.Fatalf("body = %s", r.Body)
		}
	})
	t.Run("agent GET /health", func(t *testing.T) {
		requireAgent(t)
		wantStatus(t, agentGet(t, "/health"), 200)
	})
	t.Run("GET /ic/yollar without key is 401", func(t *testing.T) {
		wantStatus(t, get(t, "/ic/yollar"), 401)
	})
	t.Run("POST /api/ajan/sor answers Y18,Y17", func(t *testing.T) {
		requireAgent(t)
		r := post(t, "/api/ajan/sor", map[string]any{"soru": sampleQuestion})
		wantStatus(t, r, 200)
		equalJSON(t, path(r.JSON(), "rota"), `["Y18","Y17"]`, "rota")
		if path(r.JSON(), "hava_verisi") != "güncel" || len(list(t, path(r.JSON(), "gerekce"), "gerekce")) == 0 {
			t.Fatalf("answer = %s", r.Body)
		}
	})
}
