package store

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestImportSeedIdempotentKeepsStatusAndHistory(t *testing.T) {
	db, ctx := newTestStore(t, false)
	res, err := db.ImportSeed(ctx, SeedOptions{Dir: seedDir})
	if err != nil || res != (SeedResult{Settlements: 23, Roads: 30, Weather: 168}) {
		t.Fatalf("first import: %+v %v", res, err)
	}
	if _, err := db.UpdateRoadStatus(ctx, "Y05", change("kapali")); err != nil {
		t.Fatal(err)
	}
	if res, err = db.ImportSeed(ctx, SeedOptions{Dir: seedDir}); err != nil || res.Settlements != 23 || res.Roads != 30 {
		t.Fatalf("re-import: %+v %v", res, err)
	}
	if r, _ := db.GetRoad(ctx, "Y05"); r.Status != "kapali" {
		t.Fatal("re-import must keep manual status")
	}
	if h, _ := db.ListHistory(ctx, HistoryFilter{}); len(h) != 1 {
		t.Fatal("re-import must keep history")
	}
	if _, err := db.ImportSeed(ctx, SeedOptions{Dir: seedDir, Reset: true}); err != nil {
		t.Fatal(err)
	}
	if r, _ := db.GetRoad(ctx, "Y05"); r.Status != "acik" {
		t.Fatal("reset must restore seed status")
	}
	if h, _ := db.ListHistory(ctx, HistoryFilter{}); len(h) != 0 {
		t.Fatal("reset must clear history")
	}
	r, _ := db.UpdateRoadStatus(ctx, "Y05", change("kapali"))
	if r.History.ID != 1 {
		t.Fatalf("reset must restart identity, got id %d", r.History.ID)
	}
}

func TestImportSeedIfEmpty(t *testing.T) {
	db, ctx := newTestStore(t, false)
	res, err := db.ImportSeedIfEmpty(ctx, seedDir)
	if err != nil || res == nil || res.Settlements != 23 || res.Weather != 168 {
		t.Fatalf("empty db: %+v %v", res, err)
	}
	if res, err = db.ImportSeedIfEmpty(ctx, seedDir); err != nil || res != nil {
		t.Fatalf("filled db must be untouched: %+v %v", res, err)
	}
	if _, err := db.pool.Exec(ctx, "DELETE FROM weather"); err != nil {
		t.Fatal(err)
	}
	if res, err = db.ImportSeedIfEmpty(ctx, seedDir); err != nil || res == nil || res.Weather != 168 || res.Settlements != 0 {
		t.Fatalf("weather-only import: %+v %v", res, err)
	}
}

// copySeed copies data/seed into a temp dir so a test can corrupt a file.
func copySeed(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	for _, f := range []string{settlementsFile, roadsFile, weatherFile} {
		b, err := os.ReadFile(filepath.Join(seedDir, f))
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, f), b, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

func TestImportSeedRejectsBadDataWritingNothing(t *testing.T) {
	cases := map[string]struct{ file, content, wantErr string }{
		"weather not array":   {weatherFile, `{"a":1}`, "dizi olmalı"},
		"weather bad time":    {weatherFile, `[{"ilce":"Hizan","zaman":"2027-01-15 05:00","kar_cm":1,"ruzgar_kmh":1,"sicaklik_c":1}]`, "zaman"},
		"weather bad number":  {weatherFile, `[{"ilce":"Hizan","zaman":"2027-01-15T05:00","kar_cm":"x","ruzgar_kmh":1,"sicaklik_c":1}]`, "kar_cm"},
		"weather duplicate":   {weatherFile, `[{"ilce":"Hizan","zaman":"2027-01-15T05:00","kar_cm":1,"ruzgar_kmh":1,"sicaklik_c":1},{"ilce":"HIZAN","zaman":"2027-02-01T05:00","kar_cm":2,"ruzgar_kmh":1,"sicaklik_c":1}]`, "tekrar ediyor"},
		"road unknown ends":   {roadsFile, `[{"id":"Y01","baslangic":"M","bitis":"ZZZ","uzunluk_km":1,"tip":"asfalt","en_yuksek_rakim_m":1,"hava_bolgesi":"Hizan","durum":"acik"}]`, ""},
		"road invalid status": {roadsFile, `[{"id":"Y01","baslangic":"M","bitis":"TAT","uzunluk_km":1,"tip":"asfalt","en_yuksek_rakim_m":1,"hava_bolgesi":"Hizan","durum":"yarim"}]`, ""},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			db, ctx := newTestStore(t, false)
			dir := copySeed(t)
			if err := os.WriteFile(filepath.Join(dir, c.file), []byte(c.content), 0o600); err != nil {
				t.Fatal(err)
			}
			_, err := db.ImportSeed(ctx, SeedOptions{Dir: dir})
			if err == nil || !strings.Contains(err.Error(), c.wantErr) {
				t.Fatalf("want error containing %q, got %v", c.wantErr, err)
			}
			var n int
			if err := db.pool.QueryRow(ctx, "SELECT (SELECT count(*) FROM settlements) + (SELECT count(*) FROM roads) + (SELECT count(*) FROM weather)").Scan(&n); err != nil || n != 0 {
				t.Fatalf("rows written despite error: %d %v", n, err)
			}
		})
	}
}

func TestImportSeedWithoutWeatherFileAndBOM(t *testing.T) {
	db, ctx := newTestStore(t, false)
	dir := copySeed(t)
	if err := os.Remove(filepath.Join(dir, weatherFile)); err != nil {
		t.Fatal(err)
	}
	res, err := db.ImportSeed(ctx, SeedOptions{Dir: dir})
	if err != nil || res.Weather != 0 || res.Settlements != 23 {
		t.Fatalf("no weather file: %+v %v", res, err)
	}
	b, _ := os.ReadFile(filepath.Join(seedDir, weatherFile))
	if err := os.WriteFile(filepath.Join(dir, weatherFile), append([]byte("\xef\xbb\xbf"), b...), 0o600); err != nil {
		t.Fatal(err)
	}
	if res, err = db.ImportSeed(ctx, SeedOptions{Dir: dir}); err != nil || res.Weather != 168 {
		t.Fatalf("BOM weather: %+v %v", res, err)
	}
}
