package coreapi

import (
	"fmt"
	"net/http"
	"regexp"

	"github.com/tetha42/code-night/backend/internal/httpkit"
	"github.com/tetha42/code-night/backend/internal/model"
	"github.com/tetha42/code-night/backend/internal/risk"
	"github.com/tetha42/code-night/backend/internal/routing"
	"github.com/tetha42/code-night/backend/internal/store"
)

// maxWeatherRecords: 24 hours × 7 districts = 168; more is a broken request.
const maxWeatherRecords = 500

var jsonContentType = regexp.MustCompile(`(?i)^application/json\b`)

func weatherFaultError() error {
	return httpkit.NewError(http.StatusServiceUnavailable, "Hava verisi alınamıyor.")
}

func jsonText(v any) string {
	b, err := httpkit.MarshalJSON(v)
	if err != nil {
		return "null"
	}
	return string(b)
}

func hourField(body httpkit.JSONObject) (int, error) {
	raw, present := body["saat"]
	if !present || raw == nil || raw == "" {
		return 0, httpkit.BadRequest("\"saat\" alanı zorunlu: 0–23 arası saat (ör. 10 ya da \"10:00\").")
	}
	if h, ok := parseHourValue(raw); ok {
		return h, nil
	}
	return 0, httpkit.BadRequest(fmt.Sprintf("Geçersiz saat: %s. 0–23 arası tam saat olmalı.", jsonText(raw)))
}

func parseHourValue(v any) (int, bool) {
	switch t := v.(type) {
	case float64:
		return risk.ParseHourNumber(t)
	case string:
		return risk.ParseHour(t)
	}
	return 0, false
}

func vehicleField(body httpkit.JSONObject) (routing.Vehicle, error) {
	if str, ok := body["arac"].(string); ok {
		if v, ok := routing.ParseVehicle(str); ok {
			return v, nil
		}
	}
	return "", httpkit.BadRequest(fmt.Sprintf("Geçersiz arac değeri: %s. Geçerli değerler: %s (ambulans = 4x4).",
		jsonText(body["arac"]), vehicleNames))
}

func (s *Server) sourceField(c *httpkit.Ctx, body httpkit.JSONObject) (string, error) {
	raw, _ := body["kaynak"].(string)
	raw = httpkit.TrimJS(raw)
	if raw == "" {
		return "", httpkit.BadRequest("\"kaynak\" alanı zorunlu: yerleşim id'si (ör. \"K06\").")
	}
	return s.findSource(c, raw)
}

// weatherFromBody parses the "hava" records of an /ic request for one hour (legacy havaKayitlariCoz).
func weatherFromBody(list any, hour int) (weatherByDistrict, error) {
	arr, ok := list.([]any)
	if !ok {
		return nil, httpkit.BadRequest("\"hava\" alanı kayıt dizisi ya da null olmalı.")
	}
	if len(arr) > maxWeatherRecords {
		return nil, httpkit.BadRequest(fmt.Sprintf("\"hava\" en fazla %d kayıt olabilir (gelen: %d).", maxWeatherRecords, len(arr)))
	}
	out := weatherByDistrict{}
	for i, item := range arr {
		where := fmt.Sprintf("\"hava\" %d. kayıt", i)
		rec, isObj := item.(map[string]any)
		if !isObj {
			return nil, httpkit.BadRequest(where + " bir nesne olmalı.")
		}
		district, _ := rec["ilce"].(string)
		if httpkit.TrimJS(district) == "" {
			return nil, httpkit.BadRequest(where + ": \"ilce\" zorunlu.")
		}
		nums := map[string]float64{}
		for _, field := range []string{"kar_cm", "ruzgar_kmh", "sicaklik_c"} {
			n, isNum := rec[field].(float64)
			if !isNum {
				return nil, httpkit.BadRequest(fmt.Sprintf("%s: \"%s\" sayı olmalı.", where, field))
			}
			nums[field] = n
		}
		if nums["kar_cm"] < 0 || nums["ruzgar_kmh"] < 0 || nums["sicaklik_c"] > 60 || nums["sicaklik_c"] < -60 {
			return nil, httpkit.BadRequest(where + ": kar ve rüzgâr eksi olamaz, sıcaklık −60…60 °C arasında olmalı.")
		}
		rawHour := rec["saat"]
		if rawHour == nil {
			rawHour = rec["zaman"]
		}
		if rawHour != nil {
			h, valid := parseHourValue(rawHour)
			if !valid {
				return nil, httpkit.BadRequest(fmt.Sprintf("%s: geçersiz saat %s.", where, jsonText(rawHour)))
			}
			if h != hour {
				continue
			}
		}
		key := risk.DistrictKey(district)
		if _, dup := out[key]; dup {
			return nil, httpkit.BadRequest(fmt.Sprintf("%s: %s için bu saatte birden fazla kayıt var.", where, district))
		}
		out[key] = &risk.Weather{SnowCm: nums["kar_cm"], WindKmh: nums["ruzgar_kmh"], TemperatureC: nums["sicaklik_c"]}
	}
	return out, nil
}

// weatherInfo is the "which weather was used" metadata of /ic answers.
type weatherInfo struct {
	weather weatherByDistrict // nil = database
	used    bool
	source  string
}

// weatherField interprets "hava": absent → database, null → no weather effect, array → those records.
func (s *Server) weatherField(body httpkit.JSONObject, hour int) (weatherInfo, error) {
	raw, present := body["hava"]
	switch {
	case !present:
		if s.fault.Load() {
			return weatherInfo{}, weatherFaultError()
		}
		return weatherInfo{nil, true, "cekirdek"}, nil
	case raw == nil:
		return weatherInfo{weatherByDistrict{}, false, "yok"}, nil
	}
	w, err := weatherFromBody(raw, hour)
	if err != nil {
		return weatherInfo{}, err
	}
	return weatherInfo{w, len(w) > 0, "govde"}, nil
}

// GET /ic/yerlesimler
func (s *Server) icSettlements(c *httpkit.Ctx) (any, error) {
	list, err := s.repo.ListSettlements(c.R.Context(), store.SettlementFilter{})
	if err != nil {
		return nil, err
	}
	type short struct {
		ID       string `json:"id"`
		Name     string `json:"ad"`
		District string `json:"ilce"`
		Kind     string `json:"tur"`
		Hospital bool   `json:"hastane"`
	}
	out := make([]short, len(list))
	for i, x := range list {
		out[i] = short{x.ID, x.Name, x.District, x.Kind, x.HasHospital}
	}
	return out, nil
}

// GET /ic/yollar (status = stored status)
func (s *Server) icRoads(c *httpkit.Ctx) (any, error) {
	return s.repo.ListRoads(c.R.Context(), store.RoadFilter{})
}

// GET /ic/hava?saat=10
func (s *Server) icWeather(c *httpkit.Ctx) (any, error) {
	hour, hasHour, err := hourQuery(c.Query, false) // 400 first
	if err != nil {
		return nil, err
	}
	if s.fault.Load() {
		return nil, weatherFaultError()
	}
	f := store.WeatherFilter{}
	if hasHour {
		f.Hour = &hour
	}
	recs, err := s.repo.ListWeather(c.R.Context(), f)
	if err != nil {
		return nil, err
	}
	if !hasHour {
		return map[string]any{"kayitlar": recs}, nil
	}
	return struct {
		hourInfo
		Records []model.WeatherRecord `json:"kayitlar"`
	}{newHourInfo(hour), recs}, nil
}

func (s *Server) faultState(*httpkit.Ctx) (any, error) {
	return map[string]bool{"hava": s.fault.Load()}, nil
}

// POST /ic/ariza and /api/ajan/ariza {hava: bool}
func (s *Server) setFault(c *httpkit.Ctx) (any, error) {
	if !jsonContentType.MatchString(c.R.Header.Get("Content-Type")) {
		return nil, httpkit.NewError(http.StatusUnsupportedMediaType, "Bu uç yalnız \"Content-Type: application/json\" kabul eder.")
	}
	body, err := httpkit.ReadJSONObject(c.R)
	if err != nil {
		return nil, err
	}
	v, ok := body["hava"].(bool)
	if !ok {
		return nil, httpkit.BadRequest("\"hava\" alanı true ya da false olmalı.")
	}
	if v != s.fault.Load() {
		s.log.Info("weather fault simulation changed", "active", v)
	}
	s.fault.Store(v)
	return s.faultState(c)
}

// POST /ic/risk {saat, hava?}
func (s *Server) icRisk(c *httpkit.Ctx) (any, error) {
	body, err := httpkit.ReadJSONObject(c.R)
	if err != nil {
		return nil, err
	}
	hour, err := hourField(body)
	if err != nil {
		return nil, err
	}
	wi, err := s.weatherField(body, hour)
	if err != nil {
		return nil, err
	}
	recs, err := s.hourlyRisk(c.R.Context(), hour, wi.weather)
	if err != nil {
		return nil, err
	}
	return struct {
		hourInfo
		WeatherUsed   bool                  `json:"hava_kullanildi"`
		WeatherSource string                `json:"hava_kaynagi"`
		Roads         []risk.RoadRiskRecord `json:"yollar"`
		Counts        risk.StatusCounts     `json:"sayilar"`
	}{newHourInfo(hour), wi.used, wi.source, recs, risk.CountStatuses(effectiveStatuses(recs))}, nil
}

// POST /ic/koyler {arac, saat, hava?}
func (s *Server) icVillages(c *httpkit.Ctx) (any, error) {
	body, err := httpkit.ReadJSONObject(c.R)
	if err != nil {
		return nil, err
	}
	vehicle, err := vehicleField(body)
	if err != nil {
		return nil, err
	}
	hour, err := hourField(body)
	if err != nil {
		return nil, err
	}
	wi, err := s.weatherField(body, hour)
	if err != nil {
		return nil, err
	}
	in, err := s.routeInput(c.R.Context(), hour, wi.weather)
	if err != nil {
		return nil, err
	}
	type village struct {
		ID         string   `json:"id"`
		Name       string   `json:"ad"`
		District   string   `json:"ilce"`
		Population *int     `json:"nufus"`
		Reachable  bool     `json:"ulasilabilir"`
		Target     *idName  `json:"hedef"`
		Cost       *float64 `json:"maliyet"`
		Roads      []string `json:"yollar"`
	}
	villages := make([]village, 0, len(in.Villages))
	unreachable, pop := 0, 0
	for _, id := range in.Villages {
		r, err := in.nearest(id, vehicle, in.Edges)
		if err != nil {
			return nil, err
		}
		st := in.Settlements[id]
		v := village{ID: id, Name: st.Name, District: st.District, Population: st.Population,
			Reachable: r.Reachable, Cost: r.Cost, Roads: r.Roads}
		if v.Roads == nil {
			v.Roads = []string{}
		}
		if r.Reachable {
			t := in.Settlements[*r.Target]
			v.Target = &idName{ID: t.ID, Name: t.Name}
		} else {
			unreachable++
			pop += popOf(st.Population)
		}
		villages = append(villages, v)
	}
	type summary struct {
		Total       int `json:"toplam"`
		Unreachable int `json:"ulasilamayan"`
		Population  int `json:"ulasilamayan_nufus"`
	}
	return struct {
		hourInfo
		Vehicle       routing.Vehicle `json:"arac"`
		WeatherUsed   bool            `json:"hava_kullanildi"`
		WeatherSource string          `json:"hava_kaynagi"`
		Villages      []village       `json:"koyler"`
		Summary       summary         `json:"ozet"`
	}{newHourInfo(hour), vehicle, wi.used, wi.source, villages, summary{len(villages), unreachable, pop}}, nil
}
