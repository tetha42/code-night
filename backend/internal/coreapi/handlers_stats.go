package coreapi

import (
	"github.com/tetha42/code-night/backend/internal/httpkit"
	"github.com/tetha42/code-night/backend/internal/model"
	"github.com/tetha42/code-night/backend/internal/routing"
	"github.com/tetha42/code-night/backend/internal/store"
)

type countKm struct {
	Count int     `json:"sayi"`
	Km    float64 `json:"km"`
}

type statusGroups struct {
	Open   countKm `json:"acik"`
	Risky  countKm `json:"riskli"`
	Closed countKm `json:"kapali"`
}

type typeGroups struct {
	Asphalt    countKm `json:"asfalt"`
	Stabilized countKm `json:"stabilize"`
	Dirt       countKm `json:"toprak"`
}

func (g *statusGroups) add(status string, km float64) {
	switch status {
	case model.StatusOpen:
		g.Open.Count, g.Open.Km = g.Open.Count+1, g.Open.Km+km
	case model.StatusRisky:
		g.Risky.Count, g.Risky.Km = g.Risky.Count+1, g.Risky.Km+km
	case model.StatusClosed:
		g.Closed.Count, g.Closed.Km = g.Closed.Count+1, g.Closed.Km+km
	}
}

func (g *typeGroups) add(roadType string, km float64) {
	var t *countKm
	switch roadType {
	case "asfalt":
		t = &g.Asphalt
	case "stabilize":
		t = &g.Stabilized
	case "toprak":
		t = &g.Dirt
	default:
		return
	}
	t.Count, t.Km = t.Count+1, t.Km+km
}

type villageRef struct {
	ID         string `json:"id"`
	Name       string `json:"ad"`
	District   string `json:"ilce"`
	Population *int   `json:"nufus"`
}

type villagePop struct {
	ID         string `json:"id"`
	Name       string `json:"ad"`
	Population *int   `json:"nufus"`
}

type hourStatistics struct {
	hourInfo
	Status      statusGroups `json:"durum"`
	Unreachable struct {
		Standard   []villagePop `json:"standart"`
		FourByFour []villagePop `json:"4x4"`
	} `json:"ulasilamayan"`
}

func popOf(p *int) int {
	if p == nil {
		return 0
	}
	return *p
}

// isolatedVillages lists villages without hospital access by STORED statuses (S1 rule, no weather).
func isolatedVillages(settlements []model.Settlement, roads []model.Road, opts routing.IsolationOptions) []villageRef {
	byID := make(map[string]model.Settlement, len(settlements))
	for _, st := range settlements {
		byID[st.ID] = st
	}
	out := []villageRef{}
	for _, id := range routing.IsolatedVillageIDs(settlements, routing.EdgesFromRoads(roads), opts) {
		st := byID[id]
		out = append(out, villageRef{ID: id, Name: st.Name, District: st.District, Population: st.Population})
	}
	return out
}

func (s *Server) hourStatistics(c *httpkit.Ctx, hour int) (*hourStatistics, error) {
	in, err := s.routeInput(c.R.Context(), hour, nil)
	if err != nil {
		return nil, err
	}
	hs := &hourStatistics{hourInfo: newHourInfo(hour)}
	for _, r := range in.Risk {
		hs.Status.add(r.Status, r.LengthKm)
	}
	hs.Unreachable.Standard, hs.Unreachable.FourByFour = []villagePop{}, []villagePop{}
	for _, v := range routing.Vehicles() {
		list := []villagePop{}
		for _, id := range in.Villages {
			res, err := in.nearest(id, v, in.Edges)
			if err != nil {
				return nil, err
			}
			if !res.Reachable {
				st := in.Settlements[id]
				list = append(list, villagePop{ID: id, Name: st.Name, Population: st.Population})
			}
		}
		if v == routing.VehicleStandard {
			hs.Unreachable.Standard = list
		} else {
			hs.Unreachable.FourByFour = list
		}
	}
	return hs, nil
}

// GET /api/istatistik[?saat=07]
func (s *Server) statistics(c *httpkit.Ctx) (any, error) {
	ctx := c.R.Context()
	hour, hasHour, err := hourQuery(c.Query, false)
	if err != nil {
		return nil, err
	}
	roads, err := s.repo.ListRoads(ctx, store.RoadFilter{})
	if err != nil {
		return nil, err
	}
	settlements, err := s.repo.ListSettlements(ctx, store.SettlementFilter{})
	if err != nil {
		return nil, err
	}
	st, err := s.repo.Statistics(ctx)
	if err != nil {
		return nil, err
	}
	var totalKm float64
	var byStatus statusGroups
	var byType typeGroups
	for _, r := range roads {
		totalKm += r.LengthKm
		byStatus.add(r.Status, r.LengthKm)
		byType.add(r.Type, r.LengthKm)
	}
	centers, villages := 0, 0
	for _, x := range settlements {
		if x.HasHospitalOrCenter() {
			centers++
		}
		if x.Kind == model.KindVillage {
			villages++
		}
	}
	totalPop := 0
	for _, d := range st.Districts {
		totalPop += d.Population
	}
	isolated := isolatedVillages(settlements, roads, routing.IsolationOptions{})
	isolatedPop := 0
	for _, v := range isolated {
		isolatedPop += popOf(v.Population)
	}
	var hourStats *hourStatistics
	if hasHour {
		if hourStats, err = s.hourStatistics(c, hour); err != nil {
			return nil, err
		}
	}
	districts := st.Districts
	if districts == nil {
		districts = []store.DistrictSummary{}
	}
	return map[string]any{
		"yollar": map[string]any{"toplam": countKm{len(roads), totalKm}, "durum": byStatus, "tip": byType},
		"yerlesimler": map[string]any{
			"merkez_sayisi": centers, "koy_sayisi": villages, "toplam_nufus": totalPop, "ilceler": districts,
		},
		"erisim": map[string]any{
			"esas": "kayitli_durum", "kopuk_koy_sayisi": len(isolated), "kopuk_nufus": isolatedPop,
			"ulasabilen_nufus": totalPop - isolatedPop, "kopuk_koyler": isolated,
		},
		"gecmis": map[string]any{"toplam_degisiklik": st.HistoryTotal, "en_cok_degisen_yol": st.MostChangedRoad},
		"hava":   map[string]any{"kayit_sayisi": st.WeatherRecordCount, "ilce_sayisi": st.WeatherDistrictCount},
		"saat":   hourStats,
	}, nil
}
