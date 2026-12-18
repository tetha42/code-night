package coreapi

import (
	"context"
	"sort"

	"github.com/tetha42/code-night/backend/internal/model"
	"github.com/tetha42/code-night/backend/internal/risk"
	"github.com/tetha42/code-night/backend/internal/routing"
	"github.com/tetha42/code-night/backend/internal/store"
)

// This file composes repository + risk engine + router (legacy depo-m2.js).
// No arithmetic of its own: scores come from internal/risk, routes from internal/routing.

// hourInfo is the hour block every hourly answer carries (legacy saatBilgisi).
type hourInfo struct {
	Hour int    `json:"saat"`
	Text string `json:"saat_metni"`
	Time string `json:"zaman"`
}

func newHourInfo(hour int) hourInfo {
	return hourInfo{Hour: hour, Text: risk.HourText(hour), Time: risk.TimeText(hour)}
}

// weatherByDistrict maps DistrictKey → weather of one hour. An empty (non-nil) map
// means "no weather effect"; nil means "read it from the database".
type weatherByDistrict map[string]*risk.Weather

// hourlyWeather loads the stored weather of one hour (legacy saatlikHava).
func (s *Server) hourlyWeather(ctx context.Context, hour int) (weatherByDistrict, error) {
	recs, err := s.repo.ListWeather(ctx, store.WeatherFilter{Hour: &hour})
	if err != nil {
		return nil, err
	}
	out := make(weatherByDistrict, len(recs))
	for _, r := range recs {
		out[risk.DistrictKey(r.District)] = risk.WeatherFromRecord(r)
	}
	return out, nil
}

// assessRoads scores roads at hour. weather nil → stored weather of that hour.
func (s *Server) assessRoads(ctx context.Context, roads []model.Road, weather weatherByDistrict, hour int) ([]risk.RoadRiskRecord, error) {
	if weather == nil {
		var err error
		if weather, err = s.hourlyWeather(ctx, hour); err != nil {
			return nil, err
		}
	}
	out := make([]risk.RoadRiskRecord, 0, len(roads))
	for _, road := range roads {
		rec, err := risk.NewRoadRiskRecord(road, weather[risk.DistrictKey(road.WeatherRegion)], hour)
		if err != nil {
			return nil, err
		}
		out = append(out, rec)
	}
	return out, nil
}

// hourlyRisk is saatlikRisk: all roads (ordered by id) scored at hour.
func (s *Server) hourlyRisk(ctx context.Context, hour int, weather weatherByDistrict) ([]risk.RoadRiskRecord, error) {
	roads, err := s.repo.ListRoads(ctx, store.RoadFilter{})
	if err != nil {
		return nil, err
	}
	return s.assessRoads(ctx, roads, weather, hour)
}

func effectiveStatuses(recs []risk.RoadRiskRecord) []string {
	out := make([]string, len(recs))
	for i, r := range recs {
		out[i] = r.Status
	}
	return out
}

func computedStatuses(recs []risk.RoadRiskRecord) []string {
	out := make([]string, len(recs))
	for i, r := range recs {
		out[i] = r.ComputedStatus
	}
	return out
}

// routeInput is what routing needs at one hour (legacy rotaGirdisi).
type routeInput struct {
	Risk        []risk.RoadRiskRecord
	Settlements map[string]model.Settlement
	Hospitals   []string       // sorted ids
	Villages    []string       // sorted ids
	Edges       []routing.Edge // Status = EFFECTIVE status at the hour
}

func (s *Server) routeInput(ctx context.Context, hour int, weather weatherByDistrict) (*routeInput, error) {
	settlements, err := s.repo.ListSettlements(ctx, store.SettlementFilter{})
	if err != nil {
		return nil, err
	}
	recs, err := s.hourlyRisk(ctx, hour, weather)
	if err != nil {
		return nil, err
	}
	in := &routeInput{
		Risk:        recs,
		Settlements: make(map[string]model.Settlement, len(settlements)),
		Hospitals:   routing.HospitalIDs(settlements),
		Villages:    routing.VillageIDs(settlements),
		Edges:       make([]routing.Edge, len(recs)),
	}
	for _, st := range settlements {
		in.Settlements[st.ID] = st
	}
	for i, r := range recs {
		in.Edges[i] = routing.Edge{ID: r.ID, Start: r.Start, End: r.End, LengthKm: r.LengthKm, Status: r.Status}
	}
	return in, nil
}

// nearest runs the nearest-hospital search for one source.
func (in *routeInput) nearest(source string, v routing.Vehicle, edges []routing.Edge) (routing.NearestResult, error) {
	return routing.NearestHospital(routing.NearestHospitalInput{
		Source: source, Vehicle: v, Roads: edges, Hospitals: in.Hospitals,
	})
}

// shortSettlement is {id, ad, ilce, tur}.
type shortSettlement struct {
	ID       string `json:"id"`
	Name     string `json:"ad"`
	District string `json:"ilce"`
	Kind     string `json:"tur"`
}

func shortOf(s model.Settlement) shortSettlement {
	return shortSettlement{ID: s.ID, Name: s.Name, District: s.District, Kind: s.Kind}
}

// idName is {id, ad}.
type idName struct {
	ID   string `json:"id"`
	Name string `json:"ad"`
}

type idNameDistrict struct {
	ID       string `json:"id"`
	Name     string `json:"ad"`
	District string `json:"ilce"`
}

type stopRef struct {
	ID   string `json:"id"`
	Name string `json:"ad"`
	Kind string `json:"tur"`
}

type otherHospital struct {
	ID    string   `json:"id"`
	Name  string   `json:"ad"`
	Cost  float64  `json:"maliyet"`
	Roads []string `json:"yollar"`
}

type routeBase struct {
	Source  shortSettlement `json:"kaynak"`
	Vehicle routing.Vehicle `json:"arac"`
	hourInfo
}

type reachableRoute struct {
	routeBase
	Reachable      bool            `json:"ulasilabilir"`
	Result         string          `json:"sonuc"`
	Target         idNameDistrict  `json:"hedef"`
	Cost           float64         `json:"maliyet"`
	TotalKm        float64         `json:"toplam_km"`
	Roads          []string        `json:"yollar"`
	Stops          []stopRef       `json:"duraklar"`
	Steps          []routing.Step  `json:"adimlar"`
	OtherHospitals []otherHospital `json:"diger_hastaneler"`
	Rationale      *rationaleData  `json:"gerekce_verisi,omitempty"`
}

type unreachableRoute struct {
	routeBase
	Reachable     bool                   `json:"ulasilabilir"`
	Result        string                 `json:"sonuc"`
	Target        *idNameDistrict        `json:"hedef"`
	Cost          *float64               `json:"maliyet"`
	TotalKm       *float64               `json:"toplam_km"`
	Roads         []string               `json:"yollar"`
	Stops         []stopRef              `json:"duraklar"`
	Steps         []routing.Step         `json:"adimlar"`
	Message       string                 `json:"mesaj"`
	BlockingRoads []routing.BlockingRoad `json:"engelleyen_yollar"`
	Rationale     *rationaleData         `json:"gerekce_verisi,omitempty"`
}

// routeAnswer builds the GET /api/rota body (legacy rotaCevabi) from a nearest-hospital result.
func (in *routeInput) routeAnswer(source string, v routing.Vehicle, hour int, r routing.NearestResult, rat *rationaleData) any {
	base := routeBase{Source: shortOf(in.Settlements[source]), Vehicle: v, hourInfo: newHourInfo(hour)}
	if !r.Reachable {
		src := in.Settlements[source]
		return unreachableRoute{
			routeBase: base, Result: "ULAŞILAMAZ",
			Roads: []string{}, Stops: []stopRef{}, Steps: []routing.Step{},
			Message: src.Name + " (" + source + ") " + string(v) + " araçla saat " + risk.HourText(hour) +
				"'de hiçbir hastaneye ulaşamıyor.",
			BlockingRoads: nonNilBlocking(r.BlockingRoads), Rationale: rat,
		}
	}
	target := in.Settlements[*r.Target]
	stops := make([]stopRef, len(r.Nodes))
	for i, id := range r.Nodes {
		st := in.Settlements[id]
		stops[i] = stopRef{ID: id, Name: st.Name, Kind: st.Kind}
	}
	others := []otherHospital{}
	for _, rk := range r.Ranking[1:] {
		others = append(others, otherHospital{ID: rk.Hospital, Name: in.Settlements[rk.Hospital].Name, Cost: rk.Cost, Roads: rk.Roads})
	}
	return reachableRoute{
		routeBase: base, Reachable: true, Result: *r.Target,
		Target: idNameDistrict{ID: target.ID, Name: target.Name, District: target.District},
		Cost:   *r.Cost, TotalKm: *r.Km, Roads: r.Roads, Stops: stops, Steps: r.Steps, OtherHospitals: others, Rationale: rat,
	}
}

func nonNilBlocking(b []routing.BlockingRoad) []routing.BlockingRoad {
	if b == nil {
		return []routing.BlockingRoad{}
	}
	return b
}

func sortStrings(s []string) { sort.Strings(s) }
