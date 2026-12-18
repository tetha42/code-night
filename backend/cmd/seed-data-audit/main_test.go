package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func write(t *testing.T, name, content string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(p, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

const goodSettlements = `{"merkezler":[{"id":"M1","ad":"T","ilce":"T","rakim_m":1650,"lat":38.5,"lon":42.3,"hastane":true}],"koyler":[{"id":"K1","ad":"K","ilce":"T","rakim_m":1700,"lat":38.6,"lon":42.4,"nufus":1}]}`
const goodRoads = `[{"id":"Y1","baslangic":"M1","bitis":"K1","uzunluk_km":3,"tip":"asfalt","en_yuksek_rakim_m":1800,"hava_bolgesi":"T","durum":"acik"}]`

func TestUsageExitsTwo(t *testing.T) {
	var out bytes.Buffer
	if code := run([]string{"only-one.json"}, &out); code != 2 || !strings.Contains(out.String(), "Kullanım:") {
		t.Fatalf("code=%d out=%q", code, out.String())
	}
}

func TestCleanExitsZero(t *testing.T) {
	var out bytes.Buffer
	code := run([]string{write(t, "s.json", goodSettlements), write(t, "r.json", goodRoads)}, &out)
	if code != 0 || !strings.Contains(out.String(), "İçe alınabilir: 2 yerleşim, 1 yol") {
		t.Fatalf("code=%d out=%q", code, out.String())
	}
}

func TestErrorsExitOneAndJSONFlagAnywhere(t *testing.T) {
	dirty := strings.Replace(goodRoads, `"asfalt"`, `"asflat"`, 1)
	var out bytes.Buffer
	code := run([]string{write(t, "s.json", goodSettlements), "-json", write(t, "r.json", dirty)}, &out)
	if code != 1 {
		t.Fatalf("code=%d", code)
	}
	var issues []map[string]string
	if err := json.Unmarshal(out.Bytes(), &issues); err != nil || len(issues) != 1 || issues[0]["tur"] != "gecersiz" {
		t.Fatalf("out=%q err=%v", out.String(), err)
	}
}

func TestMissingFileIsReportedNotCrash(t *testing.T) {
	var out bytes.Buffer
	if code := run([]string{"/nonexistent/a.json", "/nonexistent/b.json"}, &out); code != 1 || !strings.Contains(out.String(), "okunamadı") {
		t.Fatalf("code=%d out=%q", code, out.String())
	}
}
