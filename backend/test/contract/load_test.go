//go:build contract

package contract_test

import (
	"sort"
	"sync"
	"testing"
	"time"
)

// TestConcurrentStatusPatches fires 50 simultaneous PATCHes (two waves of
// concurrent requests, each wave on distinct roads) and verifies there is no
// 5xx, every request succeeds and the history count is exact.
func TestConcurrentStatusPatches(t *testing.T) {
	restoreAllRoads(t)
	roads := list(t, getOK(t, "/api/yollar"), "yollar")
	before := historyCount(t)
	originals := map[string]string{}
	ids := []string{}
	for _, r := range roads {
		id := text(path(r, "id"))
		ids = append(ids, id)
		originals[id] = text(path(r, "durum"))
	}
	type job struct{ id, to string }
	waveOne := []job{}
	for _, id := range ids {
		waveOne = append(waveOne, job{id, distinctStatus(originals[id])})
	}
	waveTwo := []job{}
	for _, id := range ids[:20] {
		waveTwo = append(waveTwo, job{id, originals[id]})
	}
	var failures []string
	var mu sync.Mutex
	run := func(jobs []job) {
		var wg sync.WaitGroup
		for _, j := range jobs {
			wg.Add(1)
			go func() {
				defer wg.Done()
				r := patch(t, "/api/yollar/"+j.id+"/durum", statusBody(j.to))
				if r.Status != 200 {
					mu.Lock()
					failures = append(failures, j.id+": "+r.Text())
					mu.Unlock()
				}
			}()
		}
		wg.Wait()
	}
	run(waveOne)
	run(waveTwo)
	if len(failures) > 0 {
		t.Fatalf("%d of 50 PATCHes failed, first: %s", len(failures), failures[0])
	}
	if got := historyCount(t) - before; got != 50 {
		t.Fatalf("history grew by %d, want 50", got)
	}
	for i, id := range ids {
		want := distinctStatus(originals[id])
		if i < 20 {
			want = originals[id]
		}
		if got := roadState(t, id); got != want {
			t.Fatalf("%s = %s, want %s", id, got, want)
		}
	}
}

// TestConcurrentReadsDuringWrites checks reads stay consistent while a writer runs.
func TestConcurrentReadsDuringWrites(t *testing.T) {
	restoreRoadStatus(t, "Y05")
	stop := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		cur := roadState(t, "Y05")
		for i := 0; i < 10; i++ {
			next := distinctStatus(cur)
			patch(t, "/api/yollar/Y05/durum", statusBody(next))
			cur = next
		}
	}()
	go func() { <-done; close(stop) }()
	var wg sync.WaitGroup
	var bad sync.Map
	for w := 0; w < 8; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				select {
				case <-stop:
					return
				default:
				}
				if r := get(t, "/api/risk?saat=07"); r.Status != 200 {
					bad.Store(r.Status, true)
				}
			}
		}()
	}
	wg.Wait()
	bad.Range(func(k, _ any) bool {
		t.Errorf("read during write answered %v", k)
		return true
	})
}

// TestLatencyOfRoadList measures GET /api/yollar. p95 is logged and the test
// fails only above 250 ms.
func TestLatencyOfRoadList(t *testing.T) {
	const n = 200
	for i := 0; i < 5; i++ { // warm up connections and caches
		get(t, "/api/yollar")
	}
	samples := make([]time.Duration, 0, n)
	for i := 0; i < n; i++ {
		start := time.Now()
		r := get(t, "/api/yollar")
		samples = append(samples, time.Since(start))
		if r.Status != 200 {
			t.Fatalf("request %d: status %d", i, r.Status)
		}
	}
	sort.Slice(samples, func(i, j int) bool { return samples[i] < samples[j] })
	p95 := samples[n*95/100-1]
	t.Logf("GET /api/yollar x%d: p50=%v p95=%v max=%v", n, samples[n/2], p95, samples[n-1])
	if p95 > 250*time.Millisecond {
		t.Fatalf("p95 latency %v exceeds 250ms", p95)
	}
}
