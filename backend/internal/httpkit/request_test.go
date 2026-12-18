package httpkit

import (
	"io"
	"log/slog"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func nilLogger() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }

func wantBadRequest(t *testing.T, err error, msg string) {
	t.Helper()
	he := AsError(err)
	if he == nil || he.Status != 400 || he.Message != msg {
		t.Fatalf("want 400 %q, got %#v", msg, err)
	}
}

func TestReadBodyLimit(t *testing.T) {
	req := httptest.NewRequest("POST", "/", strings.NewReader(strings.Repeat("a", MaxBodyBytes)))
	if text, err := ReadBody(req); err != nil || len(text) != MaxBodyBytes {
		t.Fatalf("exactly 1 MB must pass: %v", err)
	}
	req = httptest.NewRequest("POST", "/", strings.NewReader(strings.Repeat("a", MaxBodyBytes+1)))
	_, err := ReadBody(req)
	he := AsError(err)
	if he == nil || he.Status != 413 || he.Message != "İstek gövdesi çok büyük (en fazla 1 MB)." {
		t.Fatalf("want 413, got %v", err)
	}
}

func TestParseJSONObject(t *testing.T) {
	wantBadRequestFrom := func(text, msg string) {
		_, err := ParseJSONObject(text)
		wantBadRequest(t, err, msg)
	}
	wantBadRequestFrom("", "İstek gövdesi boş; JSON bekleniyor.")
	wantBadRequestFrom("  \n ", "İstek gövdesi boş; JSON bekleniyor.")
	wantBadRequestFrom("{bozuk", "İstek gövdesi geçerli bir JSON değil.")
	wantBadRequestFrom("[1,2]", "İstek gövdesi bir JSON nesnesi olmalı.")
	wantBadRequestFrom("null", "İstek gövdesi bir JSON nesnesi olmalı.")
	wantBadRequestFrom("42", "İstek gövdesi bir JSON nesnesi olmalı.")
	obj, err := ParseJSONObject("\uFEFF{\"a\":1}")
	if err != nil || obj["a"] != float64(1) {
		t.Fatalf("BOM must be tolerated: %v %v", obj, err)
	}
	if v, err := ParseJSONAny(`[1]`); err != nil || len(v.([]any)) != 1 {
		t.Fatalf("any: %v %v", v, err)
	}
}

func TestRequiredText(t *testing.T) {
	body := JSONObject{"kim": "  Vali  ", "bos": "   ", "sayi": 5.0, "uzun": strings.Repeat("a", 101)}
	if v, err := RequiredText(body, "kim", 100); err != nil || v != "Vali" {
		t.Fatalf("trim: %q %v", v, err)
	}
	for _, f := range []string{"bos", "sayi", "yok"} {
		_, err := RequiredText(body, f, 100)
		wantBadRequest(t, err, `"`+f+`" alanı zorunludur ve boş olamaz.`)
	}
	_, err := RequiredText(body, "uzun", 100)
	wantBadRequest(t, err, `"uzun" alanı en fazla 100 karakter olabilir.`)
}

func TestMustBeOneOf(t *testing.T) {
	if v, err := MustBeOneOf("", []string{"a"}, "tip"); err != nil || v != "" {
		t.Fatal("empty means no filter")
	}
	_, err := MustBeOneOf("x", []string{"asfalt", "toprak"}, "tip")
	wantBadRequest(t, err, `Geçersiz tip değeri: "x". Geçerli değerler: asfalt, toprak.`)
}

func TestIntQuery(t *testing.T) {
	q := func(s string) url.Values { v, _ := url.ParseQuery(s); return v }
	if _, ok, err := IntQuery(q(""), "limit", 1, 10); ok || err != nil {
		t.Fatal("absent")
	}
	if n, ok, err := IntQuery(q("limit=+7+"), "limit", 1, 10); n != 7 || !ok || err != nil {
		t.Fatalf("7: %d %v %v", n, ok, err)
	}
	_, _, err := IntQuery(q("limit=abc"), "limit", 1, 10)
	wantBadRequest(t, err, `"limit" bir tam sayı olmalı (gelen: "abc").`)
	_, _, err = IntQuery(q("limit=1.5"), "limit", 1, 10)
	wantBadRequest(t, err, `"limit" bir tam sayı olmalı (gelen: "1.5").`)
	_, _, err = IntQuery(q("limit=0"), "limit", 1, 10)
	wantBadRequest(t, err, `"limit" 1 ile 10 arasında olmalı (gelen: 0).`)
	_, _, err = IntQuery(q("limit=99999999999999999999"), "limit", 1, 10)
	wantBadRequest(t, err, `"limit" 1 ile 10 arasında olmalı (gelen: 100000000000000000000).`)
}

func TestListQuery(t *testing.T) {
	v, _ := url.ParseQuery("kapat=Y14, Y15,,Y14,%20Y16")
	got := ListQuery(v, "kapat")
	if strings.Join(got, "|") != "Y14|Y15|Y16" {
		t.Fatalf("got %v", got)
	}
	if got := ListQuery(v, "ac"); got == nil || len(got) != 0 {
		t.Fatalf("absent must be empty non-nil: %#v", got)
	}
}

func TestCSVSeparatorQuery(t *testing.T) {
	q := func(s string) url.Values { v, _ := url.ParseQuery(s); return v }
	if sep, err := CSVSeparatorQuery(q("")); sep != "," || err != nil {
		t.Fatal("default comma")
	}
	if sep, _ := CSVSeparatorQuery(q("ayrac=noktali_virgul")); sep != ";" {
		t.Fatal("semicolon")
	}
	_, err := CSVSeparatorQuery(q("ayrac=tab"))
	wantBadRequest(t, err, `Geçersiz ayrac değeri: "tab". Geçerli değerler: virgul, noktali_virgul.`)
}

func TestCSVOutput(t *testing.T) {
	rows := []map[string]any{
		{"id": "Y01", "ad": `Tatvan, "Merkez"`, "km": 12.5, "nufus": nil, "tam": 3.0},
		{"id": "Y02", "ad": " boşluk ", "km": 0.1, "nufus": 7.0, "tam": true},
	}
	got := ToCSV(rows, []string{"id", "ad", "km", "nufus", "tam"}, ",")
	want := "\uFEFFid,ad,km,nufus,tam\r\nY01,\"Tatvan, \"\"Merkez\"\"\",12.5,,3\r\nY02,\" boşluk \",0.1,7,true\r\n"
	if got != want {
		t.Fatalf("csv:\n%q\n%q", got, want)
	}
	semi := ToCSV(rows[:1], []string{"ad", "km"}, ";")
	if !strings.Contains(semi, "\"Tatvan, \"\"Merkez\"\"\" ;") && !strings.Contains(semi, `Tatvan, ""Merkez""`) {
		t.Fatalf("semicolon csv: %q", semi)
	}
	if strings.Contains(semi, `"Tatvan, "`) && !strings.Contains(semi, `""Merkez""`) {
		t.Fatal("quote doubling")
	}
	resp := CSVResponse("yollar.csv", got)
	if resp.Headers["Content-Disposition"] != `attachment; filename="yollar.csv"` ||
		resp.Headers["Content-Type"] != "text/csv; charset=utf-8" {
		t.Fatalf("csv headers: %v", resp.Headers)
	}
	if CSVCell(map[string]any{"a": 1.0}, ",") != `"{""a"":1}"` {
		t.Fatalf("object cell: %s", CSVCell(map[string]any{"a": 1.0}, ","))
	}
}

func TestTrimJS(t *testing.T) {
	if TrimJS("\uFEFF \u00a0x\u2003") != "x" {
		t.Fatal("trim")
	}
}
