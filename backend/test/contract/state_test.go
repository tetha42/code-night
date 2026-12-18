//go:build contract

package contract_test

import (
	"testing"
)

// roadState returns the stored status of one road.
func roadState(t testing.TB, id string) string {
	t.Helper()
	return text(path(getOK(t, "/api/yollar/"+id), "durum"))
}

// historyCount returns the total number of history rows.
func historyCount(t testing.TB) int {
	t.Helper()
	return len(list(t, getOK(t, "/api/gecmis"), "gecmis"))
}

// roadHistoryCount returns history rows for one road.
func roadHistoryCount(t testing.TB, id string) int {
	t.Helper()
	return len(list(t, getOK(t, "/api/yollar/"+id+"/gecmis"), "yol gecmisi"))
}

// statusBody builds a valid status-change body.
func statusBody(status string) map[string]any {
	return map[string]any{"durum": status, "kim": "Contract Test", "gerekce": "Contract test gerekçesi"}
}

// setRoadStatus changes a road and requires success.
func setRoadStatus(t testing.TB, id, status string) *response {
	t.Helper()
	r := patch(t, "/api/yollar/"+id+"/durum", statusBody(status))
	wantStatus(t, r, 200)
	return r
}

// restoreRoadStatus registers a cleanup that puts the road back to its
// current stored status (if it differs by then). Call BEFORE mutating.
func restoreRoadStatus(t *testing.T, id string) {
	t.Helper()
	original := roadState(t, id)
	t.Cleanup(func() {
		if roadState(t, id) != original {
			patch(t, "/api/yollar/"+id+"/durum", statusBody(original))
		}
	})
}

// restoreAllRoads snapshots every road status and restores differing ones.
func restoreAllRoads(t *testing.T) {
	t.Helper()
	snapshot := map[string]string{}
	for _, r := range list(t, getOK(t, "/api/yollar"), "yollar") {
		snapshot[text(path(r, "id"))] = text(path(r, "durum"))
	}
	t.Cleanup(func() {
		for id, want := range snapshot {
			if roadState(t, id) != want {
				patch(t, "/api/yollar/"+id+"/durum", statusBody(want))
			}
		}
	})
}

// distinctStatus returns a status different from the given one.
func distinctStatus(current string) string {
	if current == "acik" {
		return "riskli"
	}
	return "acik"
}
