package rationale

import (
	"fmt"
	"strings"

	"github.com/tetha42/code-night/backend/internal/agent/intent"
	"github.com/tetha42/code-night/backend/internal/agent/language"
)

var upperStatus = map[string]string{"acik": "AÇIK", "riskli": "RİSKLİ", "kapali": "KAPALI"}

func writeRoadStatus(c intent.Resolution, m *RiskAnswer) Answer {
	if m == nil {
		m = &RiskAnswer{}
	}
	byID := map[string]RoadRisk{}
	for _, y := range m.Roads {
		byID[y.ID] = y
	}
	wanted := c.RoadIDs
	if len(wanted) == 0 {
		wanted = []string{""}
		if c.RoadID != nil {
			wanted = []string{*c.RoadID}
		}
	}
	var selected []RoadRisk
	for _, id := range wanted {
		if y, ok := byID[id]; ok {
			selected = append(selected, y)
		}
	}
	hour := hourOr(m.Hour, c.Hour)
	if len(selected) == 0 {
		id := "?"
		if c.RoadID != nil {
			id = *c.RoadID
		}
		return Answer{Text: fmt.Sprintf("İstenen yol motor cevabında bulunamadı (%s).", id), Route: []string{}, Rationale: []string{}}
	}
	rationale := make([]string, len(selected))
	for i, y := range selected {
		rationale[i] = fmt.Sprintf("%s: %s; %s.", RoadDescription(y), StatusReason(y), VehicleEffect(y, c.Vehicle))
	}
	var text string
	if len(selected) == 1 {
		y := selected[0]
		text = fmt.Sprintf("%s (%s) saat %s %s: %s.", y.ID, endpoints(y), language.HourWithSuffix(hour),
			orElse(upperStatus[y.Status], y.Status), VehicleEffect(y, c.Vehicle))
	} else {
		parts := make([]string, len(selected))
		for i, y := range selected {
			parts[i] = y.ID + " " + language.StatusName(y.Status)
		}
		text = fmt.Sprintf("Saat %s %s.", language.HourWithSuffix(hour), strings.Join(parts, ", "))
	}
	return Answer{Text: text, Route: []string{}, Rationale: rationale}
}

func idList(roads []RoadRisk) string {
	ids := make([]string, len(roads))
	for i, y := range roads {
		ids[i] = y.ID
	}
	return strings.Join(ids, ", ")
}

func writeClosedRoads(c intent.Resolution, m *RiskAnswer) Answer {
	if m == nil {
		m = &RiskAnswer{}
	}
	var closed, risky []RoadRisk
	for _, y := range m.Roads {
		switch y.Status {
		case "kapali":
			closed = append(closed, y)
		case "riskli":
			risky = append(risky, y)
		}
	}
	counts := m.Counts
	if counts == nil {
		counts = &StatusCounts{}
	}
	pick := func(count *float64, fallback int) string {
		if count != nil {
			return language.JSNumberString(*count)
		}
		return fmt.Sprint(fallback)
	}
	text := "Saat " + language.HourWithSuffix(hourOr(m.Hour, c.Hour)) + " "
	if len(closed) > 0 {
		text += pick(counts.Closed, len(closed)) + " yol kapalı (" + idList(closed) + ")"
	} else {
		text += "kapalı yol yok"
	}
	if len(risky) > 0 {
		text += ", " + pick(counts.Risky, len(risky)) + " yol riskli (" + idList(risky) + ")"
	} else {
		text += ", riskli yol yok"
	}
	if counts.Open != nil {
		text += "; " + language.JSNumberString(*counts.Open) + " yol açık."
	} else {
		text += "."
	}
	rationale := []string{}
	for _, y := range closed {
		rationale = append(rationale, RoadDescription(y)+": "+StatusReason(y)+"; hiçbir araç geçemez.")
	}
	for _, y := range risky {
		rationale = append(rationale, RoadDescription(y)+": "+StatusReason(y)+"; yalnız 4x4 (ambulans) geçebilir.")
	}
	return Answer{Text: text, Route: []string{}, Rationale: rationale}
}

func writeVillages(c intent.Resolution, m Engine) Answer {
	k := m.Villages
	if k == nil {
		k = &VillagesAnswer{}
	}
	var cut []Village
	for _, v := range k.Villages {
		if !v.Reachable {
			cut = append(cut, v)
		}
	}
	summary := k.Summary
	if summary == nil {
		summary = &VillageSummary{}
	}
	vehicle := orElse(k.Vehicle, c.Vehicle)
	hour := hourOr(k.Hour, c.Hour)
	total := fmt.Sprint(len(k.Villages))
	if summary.Total != nil {
		total = language.JSNumberString(*summary.Total)
	}
	if len(cut) == 0 {
		return Answer{
			Text:      fmt.Sprintf("Saat %s %s ile %s köyün hepsi bir hastaneye ulaşabiliyor.", language.HourWithSuffix(hour), VehicleName(vehicle), total),
			Route:     []string{},
			Rationale: []string{},
		}
	}
	unreachable := fmt.Sprint(len(cut))
	if summary.Unreachable != nil {
		unreachable = language.JSNumberString(*summary.Unreachable)
	}
	names := make([]string, len(cut))
	for i, v := range cut {
		names[i] = fmt.Sprintf("%s (%s)", v.Name, v.ID)
	}
	text := fmt.Sprintf("Saat %s %s ile %s köyden %s tanesi hiçbir hastaneye ulaşamıyor: %s",
		language.HourWithSuffix(hour), VehicleName(vehicle), total, unreachable, strings.Join(names, ", "))
	if summary.UnreachablePop != nil {
		text += " — toplam " + language.JSNumberString(*summary.UnreachablePop) + " kişi."
	} else {
		text += "."
	}
	cutSet := map[string]bool{}
	for _, v := range cut {
		cutSet[v.ID] = true
	}
	rationale := []string{}
	hasRisky := false
	if m.Risk != nil {
		for _, y := range m.Risk.Roads {
			if cutSet[y.Start] == cutSet[y.End] {
				continue
			}
			side := orElse(y.EndName, y.End)
			if cutSet[y.Start] {
				side = orElse(y.StartName, y.Start)
			}
			rationale = append(rationale, fmt.Sprintf("%s: %s; %s → %s tarafı kopuk.", RoadDescription(y), StatusReason(y), VehicleEffect(y, vehicle), side))
			hasRisky = hasRisky || y.Status == "riskli"
		}
	}
	details := make([]string, len(cut))
	for i, v := range cut {
		details[i] = fmt.Sprintf("%s (%s, %s kişi)", v.Name, v.District, rawPtr(v.Population))
	}
	rationale = append(rationale, "Kopuk köyler: "+strings.Join(details, "; ")+".")
	if vehicle == intent.VehicleStandard && hasRisky {
		rationale = append(rationale, "Bu yollardan bazıları yalnız riskli: 4x4 araçla (ambulans) durum farklı olabilir.")
	}
	return Answer{Text: text, Route: []string{}, Rationale: rationale}
}
