package coreapi

import (
	"github.com/tetha42/code-night/backend/internal/httpkit"
	"github.com/tetha42/code-night/backend/internal/model"
	"github.com/tetha42/code-night/backend/internal/risk"
	"github.com/tetha42/code-night/backend/internal/routing"
)

// ---------------------------------------------------------------------------
// POST /ic/rota — /api/rota answer + gerekce_verisi (the facts for "why is this road closed?")
// ---------------------------------------------------------------------------

type blockerRecord struct {
	risk.RoadRiskRecord
	Reason string `json:"neden"`
	Usable bool   `json:"kullanilabilir"`
}

type idealRoute struct {
	Target  *idName  `json:"hedef"`
	TotalKm *float64 `json:"toplam_km"`
	Roads   []string `json:"yollar"`
}

type rationaleData struct {
	WeatherUsed   bool                  `json:"hava_kullanildi"`
	WeatherSource string                `json:"hava_kaynagi"`
	RouteRoads    []risk.RoadRiskRecord `json:"rota_yollari"`
	Ideal         *idealRoute           `json:"ideal"`
	Blockers      []blockerRecord       `json:"engeller"`
}

func (in *routeInput) rationale(source string, v routing.Vehicle, res routing.NearestResult, wi weatherInfo) (*rationaleData, error) {
	byID := make(map[string]risk.RoadRiskRecord, len(in.Risk))
	allOpen := make([]routing.Edge, len(in.Edges))
	for i, e := range in.Edges {
		e.Status = model.StatusOpen
		allOpen[i] = e
	}
	for _, r := range in.Risk {
		byID[r.ID] = r
	}
	ideal, err := in.nearest(source, v, allOpen)
	if err != nil {
		return nil, err
	}
	out := &rationaleData{WeatherUsed: wi.used, WeatherSource: wi.source,
		RouteRoads: []risk.RoadRiskRecord{}, Blockers: []blockerRecord{}}
	for _, id := range res.Roads {
		out.RouteRoads = append(out.RouteRoads, byID[id])
	}
	if ideal.Reachable {
		t := in.Settlements[*ideal.Target]
		out.Ideal = &idealRoute{Target: &idName{ID: t.ID, Name: t.Name}, TotalKm: ideal.Km, Roads: ideal.Roads}
	}
	added := map[string]bool{}
	add := func(id, reason string) {
		if added[id] {
			return
		}
		added[id] = true
		r := byID[id]
		out.Blockers = append(out.Blockers, blockerRecord{r, reason, v.CanUse(r.Status)})
	}
	for _, b := range res.BlockingRoads { // when unreachable the boundary roads come first
		add(b.ID, "sinirda")
	}
	if ideal.Reachable {
		for _, id := range ideal.Roads {
			if byID[id].Status != model.StatusOpen {
				add(id, "ideal_rotada")
			}
		}
	}
	return out, nil
}

func (s *Server) icRoute(c *httpkit.Ctx) (any, error) {
	body, err := httpkit.ReadJSONObject(c.R)
	if err != nil {
		return nil, err
	}
	source, err := s.sourceField(c, body) // 404 first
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
	res, err := in.nearest(source, vehicle, in.Edges)
	if err != nil {
		return nil, err
	}
	rat, err := in.rationale(source, vehicle, res, wi)
	if err != nil {
		return nil, err
	}
	return in.routeAnswer(source, vehicle, hour, res, rat), nil
}
