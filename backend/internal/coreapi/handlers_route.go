package coreapi

import (
	"errors"
	"fmt"
	"net/url"
	"strings"

	"github.com/tetha42/code-night/backend/internal/httpkit"
	"github.com/tetha42/code-night/backend/internal/risk"
	"github.com/tetha42/code-night/backend/internal/routing"
	"github.com/tetha42/code-night/backend/internal/store"
)

const hourExample = "0–23 arası bir saat olmalı (ör. 7, 07, 07:00 ya da 2027-01-15T07:00)"

var vehicleNames = "standart, 4x4"

// hourQuery reads ?saat=. required=false → ok=false when absent (legacy saatSorgu).
func hourQuery(q url.Values, required bool) (hour int, ok bool, err error) {
	raw := httpkit.QueryValue(q, "saat")
	if raw == "" {
		if required {
			return 0, false, httpkit.BadRequest(fmt.Sprintf("\"saat\" parametresi zorunlu: %s.", hourExample))
		}
		return 0, false, nil
	}
	h, valid := risk.ParseHour(raw)
	if !valid {
		return 0, false, httpkit.BadRequest(fmt.Sprintf("Geçersiz saat: \"%s\". %s.", raw, hourExample))
	}
	return h, true, nil
}

// vehicleQuery reads the required ?arac= (legacy aracSorgu).
func vehicleQuery(q url.Values) (routing.Vehicle, error) {
	raw := httpkit.QueryValue(q, "arac")
	if raw == "" {
		return "", httpkit.BadRequest(fmt.Sprintf("\"arac\" parametresi zorunlu. Geçerli değerler: %s.", vehicleNames))
	}
	v, ok := routing.ParseVehicle(raw)
	if !ok {
		return "", httpkit.BadRequest(fmt.Sprintf("Geçersiz arac değeri: \"%s\". Geçerli değerler: %s (ambulans = 4x4).", raw, vehicleNames))
	}
	return v, nil
}

// GET /api/hava?ilce=&saat=  (also GET /hava). Always an array.
func (s *Server) weatherList(c *httpkit.Ctx) (any, error) {
	ctx := c.R.Context()
	f := store.WeatherFilter{}
	if raw := httpkit.QueryValue(c.Query, "ilce"); raw != "" {
		districts, err := s.repo.WeatherDistricts(ctx)
		if err != nil {
			return nil, err
		}
		matched, ok := risk.MatchDistrict(raw, districts)
		if !ok { // 404 first, then 400
			return nil, httpkit.NotFound(fmt.Sprintf("İlçe bulunamadı: \"%s\". Bilinenler: %s.", raw, strings.Join(districts, ", ")))
		}
		f.District = matched
	}
	if hour, ok, err := hourQuery(c.Query, false); err != nil {
		return nil, err
	} else if ok {
		f.Hour = &hour
	}
	return s.repo.ListWeather(ctx, f)
}

// GET /api/risk?saat=07
func (s *Server) riskList(c *httpkit.Ctx) (any, error) {
	hour, _, err := hourQuery(c.Query, true)
	if err != nil {
		return nil, err
	}
	recs, err := s.hourlyRisk(c.R.Context(), hour, nil)
	if err != nil {
		return nil, err
	}
	return struct {
		hourInfo
		Summary         risk.StatusCounts     `json:"ozet"`
		ComputedSummary risk.StatusCounts     `json:"hesaplanan_ozet"`
		Roads           []risk.RoadRiskRecord `json:"yollar"`
	}{newHourInfo(hour), risk.CountStatuses(effectiveStatuses(recs)), risk.CountStatuses(computedStatuses(recs)), recs}, nil
}

// GET /api/risk/kurallar
func (s *Server) riskRules(*httpkit.Ctx) (any, error) { return risk.RulesDescriptionOfficial(), nil }

// GET /api/yollar/{id}/risk?saat=07
func (s *Server) roadRisk(c *httpkit.Ctx) (any, error) {
	ctx := c.R.Context()
	id := c.Params["id"]
	if _, err := s.repo.GetRoad(ctx, id); errors.Is(err, store.ErrNotFound) {
		return nil, roadNotFound(id)
	} else if err != nil {
		return nil, err
	}
	hour, _, err := hourQuery(c.Query, true)
	if err != nil {
		return nil, err
	}
	recs, err := s.hourlyRisk(ctx, hour, nil)
	if err != nil {
		return nil, err
	}
	for _, r := range recs {
		if r.ID == id {
			return struct {
				hourInfo
				risk.RoadRiskRecord
			}{newHourInfo(hour), r}, nil
		}
	}
	return nil, roadNotFound(id)
}

// findSource resolves a settlement id as given or upper-cased; 404 when unknown.
func (s *Server) findSource(c *httpkit.Ctx, raw string) (string, error) {
	for _, candidate := range []string{raw, strings.ToUpper(raw)} {
		st, err := s.repo.GetSettlement(c.R.Context(), candidate)
		if err == nil {
			return st.ID, nil
		}
		if !errors.Is(err, store.ErrNotFound) {
			return "", err
		}
	}
	return "", settlementNotFound(raw)
}

// GET /api/rota?kaynak=K06&arac=4x4&saat=07 — unreachable is still 200.
func (s *Server) route(c *httpkit.Ctx) (any, error) {
	raw := httpkit.QueryValue(c.Query, "kaynak")
	if raw == "" {
		return nil, httpkit.BadRequest("\"kaynak\" parametresi zorunlu (ör. ?kaynak=K06&arac=4x4&saat=07).")
	}
	source, err := s.findSource(c, raw)
	if err != nil {
		return nil, err
	}
	vehicle, err := vehicleQuery(c.Query)
	if err != nil {
		return nil, err
	}
	hour, _, err := hourQuery(c.Query, true)
	if err != nil {
		return nil, err
	}
	in, err := s.routeInput(c.R.Context(), hour, nil)
	if err != nil {
		return nil, err
	}
	res, err := in.nearest(source, vehicle, in.Edges)
	if err != nil {
		return nil, err
	}
	return in.routeAnswer(source, vehicle, hour, res, nil), nil
}

type villageRoute struct {
	Village struct {
		ID         string `json:"id"`
		Name       string `json:"ad"`
		District   string `json:"ilce"`
		Population *int   `json:"nufus"`
	} `json:"koy"`
	Reachable bool            `json:"ulasilabilir"`
	Result    string          `json:"sonuc"`
	Target    *idNameDistrict `json:"hedef"`
	Cost      *float64        `json:"maliyet"`
	TotalKm   *float64        `json:"toplam_km"`
	Roads     []string        `json:"yollar"`
}

// GET /api/rota/koyler?arac=&saat=
func (s *Server) villageRoutes(c *httpkit.Ctx) (any, error) {
	vehicle, err := vehicleQuery(c.Query)
	if err != nil {
		return nil, err
	}
	hour, _, err := hourQuery(c.Query, true)
	if err != nil {
		return nil, err
	}
	in, err := s.routeInput(c.R.Context(), hour, nil)
	if err != nil {
		return nil, err
	}
	villages := make([]villageRoute, 0, len(in.Villages))
	unreachable, unreachablePop := 0, 0
	for _, id := range in.Villages {
		r, err := in.nearest(id, vehicle, in.Edges)
		if err != nil {
			return nil, err
		}
		st := in.Settlements[id]
		v := villageRoute{Reachable: r.Reachable, Result: "ULAŞILAMAZ", Cost: r.Cost, TotalKm: r.Km, Roads: r.Roads}
		v.Village.ID, v.Village.Name, v.Village.District, v.Village.Population = id, st.Name, st.District, st.Population
		if r.Reachable {
			v.Result = *r.Target
			t := in.Settlements[*r.Target]
			v.Target = &idNameDistrict{ID: t.ID, Name: t.Name, District: t.District}
		} else {
			unreachable++
			if st.Population != nil {
				unreachablePop += *st.Population
			}
		}
		if v.Roads == nil {
			v.Roads = []string{}
		}
		villages = append(villages, v)
	}
	type summary struct {
		Villages    int `json:"koy_sayisi"`
		Reachable   int `json:"ulasilabilir"`
		Unreachable int `json:"ulasilamaz"`
		Population  int `json:"ulasilamayan_nufus"`
	}
	return struct {
		Vehicle routing.Vehicle `json:"arac"`
		hourInfo
		Summary  summary        `json:"ozet"`
		Villages []villageRoute `json:"koyler"`
	}{vehicle, newHourInfo(hour), summary{len(villages), len(villages) - unreachable, unreachable, unreachablePop}, villages}, nil
}
