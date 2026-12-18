package trace

import (
	"strings"
	"testing"
	"time"
)

func TestSecretsAreDroppedAndMasked(t *testing.T) {
	var lines []string
	l := New(Options{Sink: func(s string) { lines = append(lines, s) }, Secrets: []string{"super-gizli-123", "ab"}})
	tr := l.Start("t1")
	tr.Add("adim", Fields{"api_key": "sk-1", "Authorization": "x", "ic": Fields{"token": "y", "soru": "super-gizli-123 sorusu"}}, time.Millisecond)
	out := strings.Join(lines, "\n")
	for _, bad := range []string{"super-gizli-123", "sk-1", `"token"`, "Authorization"} {
		if strings.Contains(out, bad) {
			t.Errorf("%q leaked: %s", bad, out)
		}
	}
	if !strings.Contains(out, "*** sorusu") {
		t.Errorf("value must be masked, got %s", out)
	}
}

func TestRingBufferAndSequence(t *testing.T) {
	l := New(Options{Capacity: 3, Sink: func(string) {}})
	tr := l.Start("")
	for i := 0; i < 5; i++ {
		tr.Note("n", nil)
	}
	if got := l.Last(10); len(got) != 3 || got[2]["sira"] != 5.0 {
		t.Fatalf("buffer = %v", got)
	}
	if steps := tr.Steps(); len(steps) != 5 || steps[0]["sira"] != 1.0 {
		t.Fatalf("steps = %v", steps)
	}
	if tr.ID == "" {
		t.Fatal("trace needs an id")
	}
}
