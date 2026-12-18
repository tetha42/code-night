package service_test

import (
	"encoding/json"

	"github.com/tetha42/code-night/backend/internal/model"
	"github.com/tetha42/code-night/backend/internal/risk"
	"github.com/tetha42/code-night/backend/internal/routing"
)

// This file is the computing half of the fake core: weather resolution, risk,
// routing and village isolation, all delegated to the real domain packages.

type bodyWeather struct {
	District     string  `json:"ilce"`
	SnowCm       float64 `json:"kar_cm"`
	WindKmh      float64 `json:"ruzgar_kmh"`
	TemperatureC float64 `json:"sicaklik_c"`
}

func bodyHour(body map[string]any) (int, *apiErr) {
	switch v := body["saat"].(type) {
	case float64:
		if h, ok := risk.ParseHourNumber(v); ok {
			return h, nil
		}
	case string:
		if h, ok := risk.ParseHour(v); ok {
			return h, nil
		}
	}
	shown, _ := json.Marshal(body["saat"])
	return 0, &apiErr{400, "Geçersiz saat: " + string(shown)}
}

func bodyVehicle(body map[string]any) (routing.Vehicle, *apiErr) {
	text, _ := body["arac"].(string)
	if v, ok := routing.ParseVehicle(text); ok {
		return v, nil
	}
	shown, _ := json.Marshal(body["arac"])
	return "", &apiErr{400, "Geçersiz arac: " + string(shown)}
}

// weatherFor resolves the weather of a computation: the request body's "hava"
// (array → those records, null → no weather) or, if absent, the stored seed weather
// (503 during an outage). source mirrors legacy hava_kaynagi.
func weatherFor(body map[string]any, hour int, outage bool) (weather map[string]*risk.Weather, used bool, source string, err *apiErr) {
	weather = map[string]*risk.Weather{}
	raw, present := body["hava"]
	if !present {
		if outage {
			return nil, false, "", &apiErr{503, "Hava verisi alınamıyor."}
		}
		for _, k := range seed.weather {
			if k.Hour == hour {
				weather[risk.DistrictKey(k.District)] = &risk.Weather{SnowCm: k.SnowCm, WindKmh: k.WindKmh, TemperatureC: k.TemperatureC}
			}
		}
		return weather, true, "cekirdek", nil
	}
	if raw == nil {
		return weather, false, "yok", nil
	}
	encoded, _ := json.Marshal(raw)
	var records []bodyWeather
	if e := json.Unmarshal(encoded, &records); e != nil {
		return nil, false, "", &apiErr{400, "hava bir dizi olmalı"}
	}
	for _, k := range records {
		weather[risk.DistrictKey(k.District)] = &risk.Weather{SnowCm: k.SnowCm, WindKmh: k.WindKmh, TemperatureC: k.TemperatureC}
	}
	return weather, true, "govde", nil
}

func (f *fakeCore) assess(hour int, weather map[string]*risk.Weather) ([]risk.RoadRiskRecord, *apiErr) {
	out := make([]risk.RoadRiskRecord, 0, len(seed.roads))
	for _, road := range seed.roads {
		rec, e := risk.NewRoadRiskRecord(road, weather[risk.DistrictKey(road.WeatherRegion)], hour)
		if e != nil {
			return nil, &apiErr{500, e.Error()}
		}
		out = append(out, rec)
	}
	return out, nil
}

func edgesOf(recs []risk.RoadRiskRecord, openAll bool) []routing.Edge {
	edges := make([]routing.Edge, len(recs))
	for i, r := range recs {
		status := r.Status
		if openAll {
			status = model.StatusOpen
		}
		edges[i] = routing.Edge{ID: r.ID, Start: r.Start, End: r.End, LengthKm: r.LengthKm, Status: status}
	}
	return edges
}

func hospitalIDs() []string { return routing.HospitalIDs(seed.settlements) }

func (f *fakeCore) riskAnswer(body map[string]any, _ json.RawMessage, outage bool) (any, *apiErr) {
	hour, e := bodyHour(body)
	if e != nil {
		return nil, e
	}
	weather, used, _, e := weatherFor(body, hour, outage)
	if e != nil {
		return nil, e
	}
	recs, e := f.assess(hour, weather)
	if e != nil {
		return nil, e
	}
	statuses := make([]string, len(recs))
	for i, r := range recs {
		statuses[i] = r.Status
	}
	return map[string]any{
		"saat": hour, "saat_metni": risk.HourText(hour), "zaman": risk.TimeText(hour),
		"hava_kullanildi": used, "yollar": recs, "sayilar": risk.CountStatuses(statuses),
	}, nil
}

func brief(id string) map[string]any { return map[string]any{"id": id, "ad": seed.byID[id].Name} }

func (f *fakeCore) route(body map[string]any, _ json.RawMessage, outage bool) (any, *apiErr) {
	sourceID, _ := body["kaynak"].(string)
	source, ok := seed.byID[sourceID]
	if !ok {
		return nil, &apiErr{404, "Yerleşim bulunamadı: " + sourceID}
	}
	vehicle, e := bodyVehicle(body)
	if e != nil {
		return nil, e
	}
	hour, e := bodyHour(body)
	if e != nil {
		return nil, e
	}
	weather, used, src, e := weatherFor(body, hour, outage)
	if e != nil {
		return nil, e
	}
	recs, e := f.assess(hour, weather)
	if e != nil {
		return nil, e
	}
	res, err := routing.NearestHospital(routing.NearestHospitalInput{
		Source: sourceID, Vehicle: vehicle, Roads: edgesOf(recs, false), Hospitals: hospitalIDs(),
	})
	if err != nil {
		return nil, &apiErr{500, err.Error()}
	}
	answer := map[string]any{
		"kaynak": map[string]any{"id": source.ID, "ad": source.Name, "ilce": source.District, "tur": source.Kind},
		"arac":   string(vehicle), "saat": hour, "saat_metni": risk.HourText(hour), "zaman": risk.TimeText(hour),
		"ulasilabilir": res.Reachable,
	}
	if res.Reachable {
		nodes := []any{}
		for _, id := range res.Nodes {
			nodes = append(nodes, brief(id))
		}
		others := []any{}
		for _, r := range res.Ranking[1:] {
			others = append(others, map[string]any{"id": r.Hospital, "ad": seed.byID[r.Hospital].Name, "maliyet": r.Cost, "yollar": r.Roads})
		}
		answer["sonuc"], answer["hedef"], answer["maliyet"], answer["toplam_km"] = *res.Target, brief(*res.Target), *res.Cost, *res.Km
		answer["yollar"], answer["duraklar"], answer["adimlar"], answer["diger_hastaneler"] = res.Roads, nodes, res.Steps, others
	} else {
		answer["sonuc"], answer["hedef"], answer["maliyet"], answer["toplam_km"] = "ULAŞILAMAZ", nil, nil, nil
		answer["yollar"], answer["duraklar"], answer["adimlar"], answer["engelleyen_yollar"] = []string{}, []any{}, []any{}, res.BlockingRoads
	}
	answer["gerekce_verisi"] = f.routeEvidence(sourceID, vehicle, recs, res, used, src)
	return answer, nil
}

func (f *fakeCore) routeEvidence(sourceID string, vehicle routing.Vehicle, recs []risk.RoadRiskRecord, res routing.NearestResult, used bool, src string) map[string]any {
	byID := map[string]risk.RoadRiskRecord{}
	for _, r := range recs {
		byID[r.ID] = r
	}
	ideal, _ := routing.NearestHospital(routing.NearestHospitalInput{
		Source: sourceID, Vehicle: vehicle, Roads: edgesOf(recs, true), Hospitals: hospitalIDs(),
	})
	var idealOut any
	if ideal.Reachable {
		idealOut = map[string]any{"hedef": brief(*ideal.Target), "toplam_km": *ideal.Km, "yollar": ideal.Roads}
	}
	blockers := []any{}
	seen := map[string]bool{}
	add := func(id, why string) {
		if seen[id] {
			return
		}
		seen[id] = true
		raw, _ := json.Marshal(byID[id])
		m := map[string]any{}
		_ = json.Unmarshal(raw, &m)
		m["neden"], m["kullanilabilir"] = why, vehicle.CanUse(byID[id].Status)
		blockers = append(blockers, m)
	}
	for _, b := range res.BlockingRoads {
		add(b.ID, "sinirda")
	}
	if ideal.Reachable {
		for _, id := range ideal.Roads {
			if byID[id].Status != model.StatusOpen {
				add(id, "ideal_rotada")
			}
		}
	}
	routeRoads := []any{}
	for _, id := range res.Roads {
		routeRoads = append(routeRoads, byID[id])
	}
	return map[string]any{"hava_kullanildi": used, "hava_kaynagi": src, "rota_yollari": routeRoads, "ideal": idealOut, "engeller": blockers}
}

func (f *fakeCore) villages(body map[string]any, _ json.RawMessage, outage bool) (any, *apiErr) {
	vehicle, e := bodyVehicle(body)
	if e != nil {
		return nil, e
	}
	hour, e := bodyHour(body)
	if e != nil {
		return nil, e
	}
	weather, used, _, e := weatherFor(body, hour, outage)
	if e != nil {
		return nil, e
	}
	recs, e := f.assess(hour, weather)
	if e != nil {
		return nil, e
	}
	edges := edgesOf(recs, false)
	list, cut, cutPop := []any{}, 0, 0
	for _, s := range seed.settlements {
		if s.Kind != model.KindVillage {
			continue
		}
		res, err := routing.NearestHospital(routing.NearestHospitalInput{Source: s.ID, Vehicle: vehicle, Roads: edges, Hospitals: hospitalIDs()})
		if err != nil {
			return nil, &apiErr{500, err.Error()}
		}
		item := map[string]any{"id": s.ID, "ad": s.Name, "ilce": s.District, "nufus": s.Population, "ulasilabilir": res.Reachable, "hedef": nil, "maliyet": nil, "yollar": res.Roads}
		if res.Reachable {
			item["hedef"], item["maliyet"] = brief(*res.Target), *res.Cost
		} else {
			cut++
			cutPop += *s.Population
		}
		list = append(list, item)
	}
	return map[string]any{
		"saat": hour, "saat_metni": risk.HourText(hour), "arac": string(vehicle), "hava_kullanildi": used, "koyler": list,
		"ozet": map[string]any{"toplam": len(list), "ulasilamayan": cut, "ulasilamayan_nufus": cutPop},
	}, nil
}
