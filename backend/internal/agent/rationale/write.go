package rationale

import (
	"fmt"
	"strings"
	"time"

	"github.com/tetha42/code-night/backend/internal/agent/intent"
	"github.com/tetha42/code-night/backend/internal/agent/language"
)

// Number helpers (formatting only; the writer never computes) ----------------

func formatPtr(n *float64) string {
	if n == nil {
		return "null"
	}
	return language.FormatNumber(*n)
}

func rawPtr(n *float64) string {
	if n == nil {
		return "null"
	}
	return language.JSNumberString(*n)
}

func orElse(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}

func hourOr(primary *int, fallback *int) int {
	if primary != nil {
		return *primary
	}
	if fallback != nil {
		return *fallback
	}
	return 0 // legacy Number(null) === 0
}

func hh(hour int) string { return language.Pad2(hour) + ":00" }

// Weather state sentences (ister 3.5) -------------------------------------------

var dateLayouts = []string{
	time.RFC3339Nano, "2006-01-02T15:04:05.999999999Z0700", "2006-01-02T15:04:05.999999999", "2006-01-02T15:04", "2006-01-02 15:04:05", "2006-01-02",
}

func parseDateMillis(text string) (int64, bool) {
	for _, layout := range dateLayouts {
		if t, err := time.Parse(layout, text); err == nil {
			return t.UnixMilli(), true
		}
	}
	return 0, false
}

// AgeText says how long ago the weather was fetched (yasMetni).
func AgeText(receivedAt string, nowMillis int64) string {
	then, ok := parseDateMillis(receivedAt)
	if !ok {
		return "alınma zamanı bilinmiyor"
	}
	diff := max(0, nowMillis-then)
	minutes := diff / 60000
	switch {
	case minutes < 1:
		return "az önce alındı"
	case minutes < 60:
		return fmt.Sprintf("%d dk önce alındı", minutes)
	}
	hours := minutes / 60
	if hours < 48 {
		return fmt.Sprintf("%d sa önce alındı", hours)
	}
	return fmt.Sprintf("%d gün önce alındı", hours/24)
}

func (w *WeatherState) now() int64 {
	if w.NowMillis != nil {
		return *w.NowMillis
	}
	return time.Now().UnixMilli()
}

// WeatherText describes the weather data state in one phrase (havaVerisiMetni).
func WeatherText(w *WeatherState) string {
	if w == nil || w.Kind == WeatherCurrent {
		return "güncel"
	}
	reason := orElse(w.Reason, "hava servisine ulaşılamadı")
	if w.Kind == WeatherLastKnown {
		note := ""
		if w.RequestedHour != nil && (w.DataHour == nil || *w.RequestedHour != *w.DataHour) {
			note = " — " + hh(*w.RequestedHour) + " için kayıt yoktu"
		}
		return fmt.Sprintf("son bilinen (%s verisi%s, %s; %s)", hh(hourOr(w.DataHour, nil)), note, AgeText(w.ReceivedAt, w.now()), reason)
	}
	return "yok (hava hiç alınamadı; yalnız kayıtlı yol durumları, yol tipi, rakım ve gece kuralı kullanıldı; " + reason + ")"
}

// WeatherLine is the extra justification line for stale/missing weather; "" when current (havaSatiri).
func WeatherLine(w *WeatherState) string {
	if w == nil || w.Kind == WeatherCurrent {
		return ""
	}
	if w.Kind == WeatherLastKnown {
		return "Hava verisi alınamadı; risk " + hh(hourOr(w.DataHour, nil)) + " saatinin son bilinen hava kaydıyla hesaplandı " +
			"(" + AgeText(w.ReceivedAt, w.now()) + "). Kar/rüzgâr o andan beri değişmiş olabilir."
	}
	return "Hava verisi hiç alınamadı; risk yalnız yol tipi, rakım, gece kuralı ve elle girilen yol durumlarıyla " +
		"hesaplandı — kar, rüzgâr, buzlanma ve çamur etkisi YOK sayıldı, gerçek durum daha kötü olabilir."
}

// Road sentences -------------------------------------------------------------------

// VehicleName is "standart araç" or "4x4 araç (ambulans)" (aracAdi).
func VehicleName(vehicle string) string {
	if vehicle == intent.VehicleStandard {
		return "standart araç"
	}
	return "4x4 araç (ambulans)"
}

func endpoints(y RoadRisk) string {
	return orElse(y.StartName, y.Start) + "–" + orElse(y.EndName, y.End)
}

// RoadDescription is "Y20 (Mutki–Sarıçiçek, stabilize, 22 km)" (yolTanimi).
func RoadDescription(y RoadRisk) string {
	return fmt.Sprintf("%s (%s, %s, %s km)", y.ID, endpoints(y), y.Type, language.FormatNumber(y.LengthKm))
}

// ScoreExplanation is "skor 6: toprak yol +2, kar 45 cm +2" (skorAciklamasi).
func ScoreExplanation(y RoadRisk) string {
	text := "skor " + language.JSNumberString(y.Score)
	if len(y.Reasons) > 0 {
		text += ": " + strings.Join(y.Reasons, ", ")
	}
	return text
}

// StatusReason separates a manual decision from the weather calculation (durumNedeni).
func StatusReason(y RoadRisk) string {
	switch {
	case y.ManualStatus == "kapali":
		return "elle kapatıldı (hava hesabı: " + ScoreExplanation(y) + " → " + language.StatusName(y.ComputedStatus) + ")"
	case y.ManualStatus == "riskli" && y.ComputedStatus != "riskli" && y.Status == "riskli":
		return "elle riskli işaretlendi (hava hesabı: " + ScoreExplanation(y) + " → " + language.StatusName(y.ComputedStatus) + ")"
	}
	return language.StatusName(y.Status) + " (" + ScoreExplanation(y) + ")"
}

// VehicleEffect says what the road status means for the vehicle (aracEtkisi).
func VehicleEffect(y RoadRisk, vehicle string) string {
	switch y.Status {
	case "acik":
		return "her araç geçebilir"
	case "kapali":
		return "hiçbir araç geçemez"
	}
	if vehicle == intent.VehicleStandard {
		return "standart araç geçemez (yalnız açık yollar); 4x4 geçebilir"
	}
	return "4x4 (ambulans) geçebilir, uzunluğu ×1,5 sayılır; standart araç geçemez"
}

// Route ------------------------------------------------------------------------------

// inTravelDirection writes the road in the route's direction even if stored reversed.
func inTravelDirection(y RoadRisk, step *RouteStep) RoadRisk {
	if step != nil && step.From == y.End {
		y.Start, y.End, y.StartName, y.EndName = y.End, y.Start, y.EndName, y.StartName
	}
	return y
}

func routeRoadLine(road RoadRisk, step *RouteStep, vehicle string) string {
	y := inTravelDirection(road, step)
	cost := ""
	if step != nil {
		if step.Multiplier != 0 && step.Multiplier != 1 {
			cost = fmt.Sprintf("; maliyet %s × %s = %s", language.FormatNumber(step.LengthKm), language.FormatNumber(step.Multiplier), formatPtr(step.Cost))
		} else {
			cost = "; maliyet " + formatPtr(step.Cost)
		}
	}
	effect := ""
	if y.Status == "riskli" {
		effect = "; " + VehicleEffect(y, vehicle)
	}
	return RoadDescription(y) + ": " + StatusReason(y) + effect + cost + "."
}

func obstacleLine(e RoadRisk, vehicle string, onRoute, reachable bool) string {
	head := fmt.Sprintf("%s (%s) %s", e.ID, endpoints(e), StatusReason(e))
	if e.ObstacleCause == "sinirda" {
		return head + ": ulaşılabilen bölgeden dışarı çıkan yollardan biri; " + VehicleEffect(e, vehicle) + "."
	}
	if e.Status == "riskli" && vehicle != intent.VehicleStandard {
		switch {
		case onRoute:
			return head + ": en kısa rotada; 4x4 geçebildiği için rota yine bu yoldan geçiyor (×1,5 maliyetle)."
		case reachable:
			return head + ": en kısa rotada; 4x4 geçebilir ama ×1,5 maliyetle başka rota daha ucuz kaldı."
		}
		return head + ": en kısa rotada; 4x4 geçebilir (×1,5 maliyetle) ama rotanın kalanı kapalı olduğu için işe yaramıyor."
	}
	return head + ": en kısa rota bu yoldan geçerdi; " + VehicleEffect(e, vehicle) + ", bu yüzden kullanılmadı."
}

func placeOr(primary, fallback *intent.Place) intent.Place {
	switch {
	case primary != nil:
		return *primary
	case fallback != nil:
		return *fallback
	}
	return intent.Place{}
}

func writeRoute(c intent.Resolution, m *RouteAnswer) Answer {
	if m == nil {
		m = &RouteAnswer{}
	}
	ev := m.Evidence
	if ev == nil {
		ev = &RouteEvidence{}
	}
	source := placeOr(m.Source, c.Source)
	hour := hourOr(m.Hour, c.Hour)
	vehicle := orElse(m.Vehicle, c.Vehicle)
	roads := m.Roads
	rationale := []string{}
	var text string
	switch {
	case m.Reachable && len(roads) == 0:
		text = fmt.Sprintf("%s hastaneli bir ilçe merkezi: ambulans yola çıkmadan hastanededir (maliyet %s).", source.Name, formatPtr(m.Cost))
	case m.Reachable:
		target := placeOr(m.Target, nil)
		text = fmt.Sprintf("%s, %s birim maliyetle ulaşılır: %s saat %s çıkan %s %s yolunu izler (%s km).",
			target.Name, formatPtr(m.Cost), language.WithSuffix(source.Name, language.Ablative), language.HourWithSuffix(hour),
			VehicleName(vehicle), strings.Join(roads, " → "), formatPtr(m.TotalKm))
	default:
		text = fmt.Sprintf("ULAŞILAMAZ: %s saat %s %s ile hiçbir hastaneye ulaşılamıyor.",
			language.WithSuffix(source.Name, language.Ablative), language.HourWithSuffix(hour), VehicleName(vehicle))
	}

	steps := map[string]*RouteStep{}
	for i := range m.Steps {
		steps[m.Steps[i].Road] = &m.Steps[i]
	}
	for _, y := range ev.RouteRoads {
		rationale = append(rationale, routeRoadLine(y, steps[y.ID], vehicle))
	}
	onRoute := map[string]bool{}
	for _, id := range roads {
		onRoute[id] = true
	}
	for _, e := range ev.Obstacles {
		rationale = append(rationale, obstacleLine(e, vehicle, onRoute[e.ID], m.Reachable))
	}
	if ev.Obstacles == nil && m.BlockingRoads != nil {
		for _, e := range m.BlockingRoads {
			rationale = append(rationale, e.ID+" "+language.StatusName(e.Status)+": ulaşılabilen bölgeden çıkışı kesiyor.")
		}
	}

	ideal := ev.Ideal
	switch {
	case ideal != nil && m.Reachable && len(roads) > 0:
		if equalStrings(ideal.Roads, roads) {
			rationale = append(rationale, fmt.Sprintf("Hiçbir yol kapalı ya da riskli olmasaydı da en kısa rota buydu (%s, %s km).",
				strings.Join(ideal.Roads, " → "), formatPtr(ideal.TotalKm)))
		} else {
			target := placeOr(m.Target, nil)
			rationale = append(rationale, fmt.Sprintf("Hiçbir yol kapalı ya da riskli olmasaydı en kısa rota %s ile %s olurdu (%s km); "+
				"yukarıdaki engeller yüzünden %s rotası (%s km) seçildi.",
				strings.Join(ideal.Roads, " → "), ideal.Target.Name, formatPtr(ideal.TotalKm), target.Name, formatPtr(m.TotalKm)))
		}
	case ideal != nil && !m.Reachable:
		rationale = append(rationale, fmt.Sprintf("Yollar açık olsaydı %s %s ile %s km'de gidilirdi.",
			language.WithSuffix(ideal.Target.Name, language.Dative), strings.Join(ideal.Roads, " → "), formatPtr(ideal.TotalKm)))
	}
	if !m.Reachable && vehicle == intent.VehicleStandard {
		for _, e := range ev.Obstacles {
			if e.Status == "riskli" {
				rationale = append(rationale, "Engellerden bazıları yalnız riskli: 4x4 araç (ambulans) bunlardan geçebilir — 4x4 için yeniden sorun.")
				break
			}
		}
	}
	others := m.OtherHospitals
	if len(others) > 2 {
		others = others[:2]
	}
	if len(others) > 0 {
		parts := make([]string, len(others))
		for i, d := range others {
			parts[i] = fmt.Sprintf("%s %s birim (%s)", d.Name, formatPtr(d.Cost), strings.Join(d.Roads, " → "))
		}
		rationale = append(rationale, "Sonraki seçenekler: "+strings.Join(parts, "; ")+".")
	}
	return Answer{Text: text, Route: append([]string{}, roads...), Rationale: rationale}
}

func equalStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// Writer entry point ---------------------------------------------------------------------

// WriteAnswer writes the template answer for a resolution from the engine data,
// appending the weather line and the resolution's assumptions. Port of cevapYaz.
func WriteAnswer(c intent.Resolution, m Engine, weather *WeatherState) Answer {
	var out Answer
	switch c.Intent {
	case intent.Route:
		out = writeRoute(c, m.Route)
	case intent.RoadStatus:
		out = writeRoadStatus(c, m.Risk)
	case intent.ClosedRoads:
		out = writeClosedRoads(c, m.Risk)
	case intent.UnreachableVills:
		out = writeVillages(c, m)
	default:
		return Answer{Text: intent.HelpText(c), Route: []string{}, Rationale: []string{}}
	}
	if line := WeatherLine(weather); line != "" {
		out.Rationale = append(out.Rationale, line)
	}
	for _, a := range c.Assumptions {
		out.Rationale = append(out.Rationale, "Varsayım: "+a)
	}
	return out
}
