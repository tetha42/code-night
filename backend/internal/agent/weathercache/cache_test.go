package weathercache

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestFindPrefersSameHourThenEarlierThenLater(t *testing.T) {
	c := New("")
	if _, ok := c.Find(5); ok {
		t.Fatal("empty cache must find nothing")
	}
	c.hours[8], c.hours[12] = Entry{Taken: "a"}, Entry{Taken: "b"}
	for hour, want := range map[int]int{12: 12, 11: 8, 5: 8, 23: 12} {
		if f, ok := c.Find(hour); !ok || f.DataHour != want {
			t.Errorf("Find(%d) = %d, want %d", hour, f.DataHour, want)
		}
	}
}

func TestSaveLoadRoundTripIsAtomicAndSurvivesCorruption(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, FileName)
	fixed := time.Date(2027, 1, 15, 10, 0, 0, 0, time.UTC)
	c := New(path, WithClock(func() time.Time { return fixed }))
	h := 10
	c.Save(10, []Record{{District: "Mutki", Hour: &h, SnowCm: 12, WindKmh: 30, TemperatureC: -5}})

	reloaded := New(path)
	if n := reloaded.Load(); n != 1 {
		t.Fatalf("loaded %d hours", n)
	}
	f, _ := reloaded.Find(10)
	if f.Taken != "2027-01-15T10:00:00.000Z" || f.Records[0].SnowCm != 12 {
		t.Fatalf("entry = %+v", f)
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 1 {
		t.Fatalf("temp files left: %v", entries)
	}

	if err := os.WriteFile(path, []byte("{bozuk"), 0o644); err != nil {
		t.Fatal(err)
	}
	var logged bool
	broken := New(path, WithLog(func(string, map[string]any) { logged = true }))
	if broken.Load() != 0 || !logged || broken.Summary() != nil {
		t.Fatal("corrupt file must mean an empty, logged start")
	}
}

func TestSaveAllGroupsByHourAndForBodyStripsHourFields(t *testing.T) {
	c := New("")
	h0, h1 := 0, 1
	c.SaveAll([]Record{
		{District: "A", Hour: &h0}, {District: "B", Hour: &h0}, {District: "A", Hour: &h1},
		{District: "C", Time: "2027-01-15T05:00"}, {District: "D"}, // hour from time; no hour at all (skipped)
	})
	if s := c.Summary(); s == nil || s.HourCount != 3 {
		t.Fatalf("summary = %+v", s)
	}
	f, _ := c.Find(0)
	body := ForBody(f.Records)
	if len(body) != 2 || body[0].District != "A" {
		t.Fatalf("body = %+v", body)
	}
}
