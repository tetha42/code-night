package coreapi

import (
	"errors"
	"fmt"
	"strings"

	"github.com/tetha42/code-night/backend/internal/httpkit"
	"github.com/tetha42/code-night/backend/internal/model"
	"github.com/tetha42/code-night/backend/internal/risk"
	"github.com/tetha42/code-night/backend/internal/store"
)

// ---------------------------------------------------------------------------
// CSV exports: same filters as the JSON lists, only the format differs.
// ---------------------------------------------------------------------------

var (
	roadColumns = []string{"id", "baslangic", "baslangic_ad", "bitis", "bitis_ad", "uzunluk_km", "tip",
		"en_yuksek_rakim_m", "hava_bolgesi", "durum"}
	roadRiskColumns   = []string{"saat", "skor", "hesaplanan_durum", "etkin_durum"}
	settlementColumns = []string{"id", "ad", "ilce", "tur", "rakim_m", "lat", "lon", "hastane", "nufus"}
	historyColumns    = []string{"id", "yol_id", "baslangic_ad", "bitis_ad", "kim", "ne_zaman",
		"eski_durum", "yeni_durum", "gerekce"}
)

func csvAnswer(file string, list any, columns []string, sep string) (any, error) {
	rows, err := httpkit.ToRows(list)
	if err != nil {
		return nil, err
	}
	return httpkit.CSVResponse(file, httpkit.ToCSV(rows, columns, sep)), nil
}

// GET /api/yollar.csv[?saat=]
func (s *Server) roadsCSV(c *httpkit.Ctx) (any, error) {
	f, err := s.roadFilter(c)
	if err != nil {
		return nil, err
	}
	roads, err := s.repo.ListRoads(c.R.Context(), f)
	if err != nil {
		return nil, err
	}
	sep, err := httpkit.CSVSeparatorQuery(c.Query)
	if err != nil {
		return nil, err
	}
	hour, hasHour, err := hourQuery(c.Query, false)
	if err != nil {
		return nil, err
	}
	if !hasHour {
		return csvAnswer("yollar.csv", roads, roadColumns, sep)
	}
	recs, err := s.hourlyRisk(c.R.Context(), hour, nil)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]risk.RoadRiskRecord, len(recs))
	for _, r := range recs {
		byID[r.ID] = r
	}
	rows, err := httpkit.ToRows(roads)
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		r := byID[row["id"].(string)]
		row["saat"], row["skor"] = risk.HourText(hour), r.Score
		row["hesaplanan_durum"], row["etkin_durum"] = r.ComputedStatus, r.Status
	}
	cols := append(append([]string{}, roadColumns...), roadRiskColumns...)
	return httpkit.CSVResponse("yollar.csv", httpkit.ToCSV(rows, cols, sep)), nil
}

// GET /api/yerlesimler.csv
func (s *Server) settlementsCSV(c *httpkit.Ctx) (any, error) {
	f, err := s.settlementFilter(c)
	if err != nil {
		return nil, err
	}
	list, err := s.repo.ListSettlements(c.R.Context(), f)
	if err != nil {
		return nil, err
	}
	sep, err := httpkit.CSVSeparatorQuery(c.Query)
	if err != nil {
		return nil, err
	}
	return csvAnswer("yerlesimler.csv", list, settlementColumns, sep)
}

// GET /api/gecmis.csv
func (s *Server) historyCSV(c *httpkit.Ctx) (any, error) {
	f, err := s.historyFilter(c)
	if err != nil {
		return nil, err
	}
	list, err := s.repo.ListHistory(c.R.Context(), f)
	if err != nil {
		return nil, err
	}
	sep, err := httpkit.CSVSeparatorQuery(c.Query)
	if err != nil {
		return nil, err
	}
	return csvAnswer("gecmis.csv", list, historyColumns, sep)
}

// ---------------------------------------------------------------------------
// POST /api/yollar/toplu-durum
// ---------------------------------------------------------------------------

var bulkFilterFields = []string{"hava_bolgesi", "tip", "durum", "yollar"}

// jsText renders a JSON value like a JavaScript template literal would.
func jsText(v any) string {
	switch t := v.(type) {
	case nil:
		return "null"
	case string:
		return t
	case float64:
		return httpkit.FormatNumber(t)
	case bool:
		return fmt.Sprint(t)
	case []any:
		parts := make([]string, len(t))
		for i, x := range t {
			if x != nil {
				parts[i] = jsText(x)
			}
		}
		return strings.Join(parts, ",")
	}
	return "[object Object]"
}

func (s *Server) bulkStatus(c *httpkit.Ctx) (any, error) {
	ctx := c.R.Context()
	body, err := httpkit.ReadJSONObject(c.R)
	if err != nil {
		return nil, err
	}
	filter, err := httpkit.MustBeObject(body["filtre"], "filtre")
	if err != nil {
		return nil, err
	}
	var extra []string
	for k := range filter {
		known := false
		for _, f := range bulkFilterFields {
			known = known || f == k
		}
		if !known {
			extra = append(extra, k)
		}
	}
	if len(extra) > 0 {
		sortStrings(extra)
		return nil, httpkit.BadRequest(fmt.Sprintf("Bilinmeyen filtre alanı: %s. Geçerli: %s.",
			strings.Join(extra, ", "), strings.Join(bulkFilterFields, ", ")))
	}
	filled := func(k string) bool { v, ok := filter[k]; return ok && v != nil && v != "" }
	any1 := false
	for _, f := range bulkFilterFields {
		any1 = any1 || filled(f)
	}
	if !any1 {
		return nil, httpkit.BadRequest("En az bir filtre gerekli (tüm yolları yanlışlıkla değiştirmeyelim).")
	}
	rf := store.RoadFilter{}
	// 404s first
	if filled("hava_bolgesi") {
		raw, ok := filter["hava_bolgesi"].(string)
		if !ok {
			return nil, httpkit.BadRequest("\"filtre.hava_bolgesi\" metin olmalı.")
		}
		meta, err := s.repo.Meta(ctx)
		if err != nil {
			return nil, err
		}
		matched, found := risk.MatchDistrict(raw, meta.WeatherRegions)
		if !found {
			return nil, httpkit.NotFound("Hava bölgesi bulunamadı: " + raw)
		}
		rf.WeatherRegion = matched
	}
	var ids map[string]bool
	if filled("yollar") {
		list, ok := filter["yollar"].([]any)
		strs := make([]string, 0, len(list))
		for _, x := range list {
			str, isStr := x.(string)
			ok = ok && isStr
			strs = append(strs, str)
		}
		if !ok {
			return nil, httpkit.BadRequest("\"filtre.yollar\" yol id'lerinden oluşan bir dizi olmalı.")
		}
		missing, err := s.repo.UnknownRoadIDs(ctx, strs)
		if err != nil {
			return nil, err
		}
		if len(missing) > 0 {
			return nil, httpkit.NotFound("Yol bulunamadı: " + strings.Join(missing, ", "))
		}
		ids = map[string]bool{}
		for _, id := range strs {
			ids[id] = true
		}
	}
	// then 400s
	if filled("tip") {
		if rf.Type, err = httpkit.MustBeOneOf(jsText(filter["tip"]), model.RoadTypes, "filtre.tip"); err != nil {
			return nil, err
		}
	}
	if filled("durum") {
		if rf.Status, err = httpkit.MustBeOneOf(jsText(filter["durum"]), model.Statuses, "filtre.durum"); err != nil {
			return nil, err
		}
	}
	change, err := statusChangeFromBody(body)
	if err != nil {
		return nil, err
	}
	roads, err := s.repo.ListRoads(ctx, rf)
	if err != nil {
		return nil, err
	}
	targets := []string{}
	for _, r := range roads {
		if ids == nil || ids[r.ID] {
			targets = append(targets, r.ID)
		}
	}
	res, err := s.repo.BulkUpdateRoadStatus(ctx, targets, change)
	if errors.Is(err, store.ErrNotFound) {
		return nil, httpkit.NotFound("Yol bulunamadı")
	} else if err != nil {
		return nil, err
	}
	normalizeBulk(&res)
	return struct {
		Matched int `json:"eslesen_sayisi"`
		store.BulkStatusResult
	}{len(targets), res}, nil
}

func normalizeBulk(r *store.BulkStatusResult) {
	if r.Changed == nil {
		r.Changed = []store.BulkChange{}
	}
	if r.Skipped == nil {
		r.Skipped = []store.BulkSkip{}
	}
}
