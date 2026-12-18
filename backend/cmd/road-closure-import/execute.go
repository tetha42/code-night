package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"

	"github.com/tetha42/code-night/backend/internal/closure"
)

// execute loads and validates the list, then previews or imports it.
func execute(opts options, stdout io.Writer, client *http.Client) error {
	raw, err := os.ReadFile(opts.file)
	if err != nil {
		return err
	}
	list, err := closure.ParseJSON(raw)
	if err != nil {
		return err
	}
	label := opts.file
	if list.Source != nil {
		label = *list.Source
	}
	fmt.Fprintf(stdout, "Kapatma listesi: %s — %d yol: %s\n", label, len(list.IDs), strings.Join(list.IDs, ", "))
	base := strings.TrimRight(opts.api, "/")
	if opts.dryRun {
		return previewIsolation(base, list, stdout, client)
	}
	body, err := buildBody(raw, list, opts)
	if err != nil {
		return err
	}
	return importList(base, body, stdout, client)
}

// isolationSummary is the part of the API answer shared by preview and import.
type isolationSummary struct {
	Villages []struct {
		ID         string `json:"id"`
		Name       string `json:"ad"`
		District   string `json:"ilce"`
		Population int    `json:"nufus"`
	} `json:"koyler"`
	TotalPopulation int `json:"toplam_nufus"`
	VillageCount    int `json:"koy_sayisi"`
}

// printIsolation matches legacy sonucuYaz.
func printIsolation(w io.Writer, s isolationSummary) {
	fmt.Fprintf(w, "Hastaneye ulaşımı kalmayan köyler (%d):\n", s.VillageCount)
	for _, k := range s.Villages {
		fmt.Fprintf(w, "  %s %s (%s) — nüfus %d\n", k.ID, k.Name, k.District, k.Population)
	}
	if len(s.Villages) == 0 {
		fmt.Fprintln(w, "  (yok — her köy en az bir hastaneye ulaşabiliyor)")
	}
	fmt.Fprintf(w, "TOPLAM NÜFUS: %d\n", s.TotalPopulation)
}

func previewIsolation(base string, list closure.List, stdout io.Writer, client *http.Client) error {
	target := base + "/api/analiz/izole-koyler?kapat=" + url.QueryEscape(strings.Join(list.IDs, ","))
	data, err := call(client, http.MethodGet, target, nil)
	if err != nil {
		return err
	}
	var summary isolationSummary
	if err := json.Unmarshal(data, &summary); err != nil {
		return fmt.Errorf("sunucu cevabı çözülemedi: %w", err)
	}
	fmt.Fprintln(stdout, "KURU ÇALIŞMA: sunucuya hiçbir şey yazılmadı.")
	printIsolation(stdout, summary)
	return nil
}

// buildBody produces the exact POST /api/kapatma/ice-aktar body: the list file
// itself, with the optional "kim" / "gerekce" overrides merged in. A file
// without overrides is sent unchanged.
func buildBody(raw []byte, list closure.List, opts options) ([]byte, error) {
	if opts.who == "" && opts.reason == "" {
		return bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF}), nil
	}
	var data any
	if err := json.Unmarshal(bytes.TrimPrefix(raw, []byte{0xEF, 0xBB, 0xBF}), &data); err != nil {
		return nil, err
	}
	body, isObject := data.(map[string]any)
	if !isObject { // bare array or object array → wrap so the overrides have a place
		body = map[string]any{"kapatilan_yollar": list.IDs}
	}
	if opts.who != "" {
		body["kim"] = opts.who
	}
	if opts.reason != "" {
		body["gerekce"] = opts.reason
	}
	if _, _, err := closure.ExtraFields(body); err != nil {
		return nil, err
	}
	return json.Marshal(body)
}

// importResponse is the POST /api/kapatma/ice-aktar answer (fields used here).
type importResponse struct {
	Closed        []string         `json:"kapatilan"`
	AlreadyClosed []string         `json:"zaten_kapali"`
	HistoryCount  int              `json:"gecmis_kayitlari"`
	Who           string           `json:"kim"`
	Isolated      isolationSummary `json:"izole"`
}

func importList(base string, body []byte, stdout io.Writer, client *http.Client) error {
	data, err := call(client, http.MethodPost, base+"/api/kapatma/ice-aktar", body)
	if err != nil {
		return err
	}
	var res importResponse
	if err := json.Unmarshal(data, &res); err != nil {
		return fmt.Errorf("sunucu cevabı çözülemedi: %w", err)
	}
	fmt.Fprintf(stdout, "Kapatılan: %s\n", joinOrDash(res.Closed))
	fmt.Fprintf(stdout, "Zaten kapalı (atlandı): %s\n", joinOrDash(res.AlreadyClosed))
	fmt.Fprintf(stdout, "Geçmişe yazılan kayıt: %d (kim: %s)\n", res.HistoryCount, res.Who)
	printIsolation(stdout, res.Isolated)
	fmt.Fprintf(stdout, "API: %s\n", base)
	return nil
}

func joinOrDash(ids []string) string {
	if len(ids) == 0 {
		return "-"
	}
	return strings.Join(ids, ", ")
}

// call performs one request. Non-2xx answers become errors carrying the API's
// {"hata":{"kod","mesaj"}} message.
func call(client *http.Client, method, target string, body []byte) ([]byte, error) {
	req, err := http.NewRequest(method, target, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Accept", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("sunucuya ulaşılamadı: %w", err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		var apiErr struct {
			Error struct {
				Message string `json:"mesaj"`
			} `json:"hata"`
		}
		if json.Unmarshal(data, &apiErr) == nil && apiErr.Error.Message != "" {
			return nil, fmt.Errorf("%s (HTTP %d)", apiErr.Error.Message, resp.StatusCode)
		}
		return nil, fmt.Errorf("sunucu hatası: HTTP %d", resp.StatusCode)
	}
	return data, nil
}
