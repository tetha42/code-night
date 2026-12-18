// Package risk is the pure risk engine of Kış Kalkanı (port of legacy risk.js).
// It knows nothing about the database or HTTP: same input → same output.
//
// Exported API
//
//	Constants:  ScenarioDay, NoHour
//	Types:      Rules, Step, ThresholdPoints, NightRule, MudRule, StatusThresholds,
//	            Weather, Components, Score, RoadRisk, RoadRiskRecord, StatusCounts
//	Rules:      DefaultRules() Rules; (Rules) ScoreRoad, StatusFromScore, IsNightHour,
//	            Explain, Assess, Describe
//	Shortcuts:  ScoreRoad, StatusFromScore, IsNightHour, Assess (use the official rules)
//	Status:     WorseStatus(a, b), EffectiveStatus(manual, computed), CountStatuses(statuses)
//	Scoring:    StepPoints(value, steps), Explain(road, weather, components)
//	Records:    NewRoadRiskRecord(road, weather, hour) RoadRiskRecord (legacy riskKaydi)
//	Hours:      ParseHour(string), ParseHourNumber(float64), HourText(h), TimeText(h)
//	Districts:  DistrictKey(s), MatchDistrict(input, districts)
//	Weather IO: ParseWeatherRecord(raw, index), ParseWeatherFile(jsonBytes) ([]model.WeatherRecord, error)
//	Docs:       RulesDescription (GET /api/risk/kurallar body), Rules.Describe(), RulesDescriptionOfficial()
//
// Hours are plain ints 0..23; NoHour (-1) means "no query hour" (legacy null):
// the night rule then scores 0. A nil *Weather means "no weather" (legacy null).
// Struct JSON tags equal the legacy JS object keys, so results can be returned
// from the API as they are.
package risk

import (
	"fmt"
	"math"

	"github.com/tetha42/code-night/backend/internal/model"
)

// ScenarioDay is the day of the 24-hour records in hava.json.
const ScenarioDay = "2027-01-15"

// NoHour means the query carries no hour (legacy `null`).
const NoHour = -1

// Step is one rung of a tiered table: the first rung whose AtLeast is met wins.
type Step struct {
	AtLeast float64 `json:"en_az"`
	Points  int     `json:"puan"`
}

// ThresholdPoints is a single "at least" threshold worth Points.
type ThresholdPoints struct {
	AtLeast float64 `json:"en_az"`
	Points  int     `json:"puan"`
}

// IcingRule scores temperatures at or below AtMost.
type IcingRule struct {
	AtMost float64 `json:"en_fazla"`
	Points int     `json:"puan"`
}

// NightRule (S4): hours in [Start, End) wrapping midnight, roads at/above AltitudeAtLeast.
type NightRule struct {
	Start           int `json:"baslangic"`
	End             int `json:"bitis"`
	AltitudeAtLeast int `json:"rakim_en_az"`
	Points          int `json:"puan"`
}

// MudRule (S4): RoadType roads with temperature strictly above TemperatureAbove.
type MudRule struct {
	RoadType         string  `json:"tip"`
	TemperatureAbove float64 `json:"sicaklik_ustu"`
	Points           int     `json:"puan"`
}

// StatusThresholds: score >= Closed → kapali, >= Risky → riskli, else acik.
type StatusThresholds struct {
	Risky  int `json:"riskli"`
	Closed int `json:"kapali"`
}

// Rules is the official scoring table (legacy RISK_KURALLARI), in one place.
type Rules struct {
	RoadTypePoints map[string]int   `json:"tip"`
	SnowSteps      []Step           `json:"kar_cm"`
	WindSteps      []Step           `json:"ruzgar_kmh"`
	Altitude       ThresholdPoints  `json:"rakim_m"`
	Icing          IcingRule        `json:"sicaklik_c"`
	Night          NightRule        `json:"gece"`
	Mud            MudRule          `json:"camur"`
	Thresholds     StatusThresholds `json:"-"`
}

var officialRules = Rules{
	RoadTypePoints: map[string]int{"asfalt": 0, "stabilize": 1, "toprak": 2},
	SnowSteps:      []Step{{50, 3}, {30, 2}, {10, 1}},
	WindSteps:      []Step{{60, 2}, {40, 1}},
	Altitude:       ThresholdPoints{AtLeast: 1800, Points: 1},
	Icing:          IcingRule{AtMost: -10, Points: 1},
	Night:          NightRule{Start: 22, End: 6, AltitudeAtLeast: 1800, Points: 1},
	Mud:            MudRule{RoadType: "toprak", TemperatureAbove: 0, Points: 1},
	Thresholds:     StatusThresholds{Risky: 3, Closed: 5},
}

// DefaultRules returns a private copy of the official rule table.
func DefaultRules() Rules {
	r := officialRules
	r.RoadTypePoints = map[string]int{}
	for k, v := range officialRules.RoadTypePoints {
		r.RoadTypePoints[k] = v
	}
	r.SnowSteps = append([]Step(nil), officialRules.SnowSteps...)
	r.WindSteps = append([]Step(nil), officialRules.WindSteps...)
	return r
}

// Weather is the weather of one district at one hour (legacy hava object).
type Weather struct {
	SnowCm       float64 `json:"kar_cm"`
	WindKmh      float64 `json:"ruzgar_kmh"`
	TemperatureC float64 `json:"sicaklik_c"`
}

// WeatherFromRecord converts a stored record to the engine input.
func WeatherFromRecord(r model.WeatherRecord) *Weather {
	return &Weather{SnowCm: r.SnowCm, WindKmh: r.WindKmh, TemperatureC: r.TemperatureC}
}

// Components are the per-factor points (legacy bilesenler); field order = JSON order.
type Components struct {
	RoadType int `json:"tip"`
	Snow     int `json:"kar"`
	Wind     int `json:"ruzgar"`
	Altitude int `json:"rakim"`
	Icing    int `json:"buzlanma"`
	Night    int `json:"gece"`
	Mud      int `json:"camur"`
}

// Total sums all components.
func (c Components) Total() int {
	return c.RoadType + c.Snow + c.Wind + c.Altitude + c.Icing + c.Night + c.Mud
}

// Score is the result of ScoreRoad (legacy { skor, bilesenler }).
type Score struct {
	Total      int        `json:"skor"`
	Components Components `json:"bilesenler"`
}

func isFinite(x float64) bool { return !math.IsNaN(x) && !math.IsInf(x, 0) }

// StepPoints returns the points of the first step whose AtLeast value is met (legacy basamakPuani).
func StepPoints(value float64, steps []Step) int {
	if !isFinite(value) {
		return 0
	}
	for _, s := range steps {
		if value >= s.AtLeast {
			return s.Points
		}
	}
	return 0
}

// IsNightHour reports whether hour is inside the night range (start inclusive, end exclusive).
func (r Rules) IsNightHour(hour int) bool {
	if hour < 0 || hour > 23 {
		return false
	}
	if r.Night.Start > r.Night.End {
		return hour >= r.Night.Start || hour < r.Night.End
	}
	return hour >= r.Night.Start && hour < r.Night.End
}

// IsNightHour uses the official rules.
func IsNightHour(hour int) bool { return officialRules.IsNightHour(hour) }

// ScoreRoad scores one road for a weather record and query hour (legacy riskSkoru).
// An unknown road type is a programmer error.
func (r Rules) ScoreRoad(road model.Road, weather *Weather, hour int) (Score, error) {
	typePoints, ok := r.RoadTypePoints[road.Type]
	if !ok {
		return Score{}, fmt.Errorf("Bilinmeyen yol tipi: %s", road.Type)
	}
	var w Weather
	hasTemp := false
	if weather != nil {
		w = *weather
		hasTemp = isFinite(w.TemperatureC)
	}
	c := Components{
		RoadType: typePoints,
		Snow:     StepPoints(w.SnowCm, r.SnowSteps),
		Wind:     StepPoints(w.WindKmh, r.WindSteps),
	}
	if float64(road.MaxAltitudeM) >= r.Altitude.AtLeast {
		c.Altitude = r.Altitude.Points
	}
	if hasTemp && w.TemperatureC <= r.Icing.AtMost {
		c.Icing = r.Icing.Points
	}
	if r.IsNightHour(hour) && road.MaxAltitudeM >= r.Night.AltitudeAtLeast {
		c.Night = r.Night.Points
	}
	if road.Type == r.Mud.RoadType && hasTemp && w.TemperatureC > r.Mud.TemperatureAbove {
		c.Mud = r.Mud.Points
	}
	return Score{Total: c.Total(), Components: c}, nil
}

// ScoreRoad scores with the official rules.
func ScoreRoad(road model.Road, weather *Weather, hour int) (Score, error) {
	return officialRules.ScoreRoad(road, weather, hour)
}

// StatusFromScore maps a score to a status: 0–2 acik, 3–4 riskli, 5+ kapali.
func (r Rules) StatusFromScore(score int) string {
	if score >= r.Thresholds.Closed {
		return model.StatusClosed
	}
	if score >= r.Thresholds.Risky {
		return model.StatusRisky
	}
	return model.StatusOpen
}

// StatusFromScore uses the official rules.
func StatusFromScore(score int) string { return officialRules.StatusFromScore(score) }

func statusBadness(s string) int {
	switch s {
	case model.StatusRisky:
		return 1
	case model.StatusClosed:
		return 2
	}
	return 0
}

// WorseStatus returns the worse of two statuses (legacy dahaKotu).
func WorseStatus(a, b string) string {
	if statusBadness(b) > statusBadness(a) {
		return b
	}
	return a
}

// EffectiveStatus applies the manual-status rule (legacy etkinDurum): manual kapali
// always wins; manual riskli is a floor; manual acik leaves the computed status.
func EffectiveStatus(manual, computed string) string {
	switch manual {
	case model.StatusClosed:
		return model.StatusClosed
	case model.StatusRisky:
		return WorseStatus(model.StatusRisky, computed)
	}
	return computed
}

// Explain lists the human-readable reasons of every scoring factor (legacy gerekceler).
func (r Rules) Explain(road model.Road, weather *Weather, c Components) []string {
	lines := []string{}
	var w Weather
	if weather != nil {
		w = *weather
	}
	span := HourText(r.Night.Start) + "–" + HourText(r.Night.End)
	if c.RoadType != 0 {
		lines = append(lines, fmt.Sprintf("%s yol +%d", road.Type, c.RoadType))
	}
	if c.Snow != 0 {
		lines = append(lines, fmt.Sprintf("kar %s cm +%d", jsNumber(w.SnowCm), c.Snow))
	}
	if c.Wind != 0 {
		lines = append(lines, fmt.Sprintf("rüzgâr %s km/s +%d", jsNumber(w.WindKmh), c.Wind))
	}
	if c.Altitude != 0 {
		lines = append(lines, fmt.Sprintf("rakım %d m +%d", road.MaxAltitudeM, c.Altitude))
	}
	if c.Icing != 0 {
		lines = append(lines, fmt.Sprintf("buzlanma %s °C +%d", jsNumber(w.TemperatureC), c.Icing))
	}
	if c.Night != 0 {
		lines = append(lines, fmt.Sprintf("gece %s, rakım %d m +%d", span, road.MaxAltitudeM, c.Night))
	}
	if c.Mud != 0 {
		lines = append(lines, fmt.Sprintf("çamur %s °C (toprak yol) +%d", jsNumber(w.TemperatureC), c.Mud))
	}
	return lines
}

// Explain uses the official rules.
func Explain(road model.Road, weather *Weather, c Components) []string {
	return officialRules.Explain(road, weather, c)
}

// RoadRisk is the full risk of one road at one hour (legacy yolRiski). Status is the
// effective status (manual rules applied); ManualStatus is the road's stored status.
type RoadRisk struct {
	Score          int        `json:"skor"`
	Components     Components `json:"bilesenler"`
	Reasons        []string   `json:"gerekceler"`
	ComputedStatus string     `json:"hesaplanan_durum"`
	ManualStatus   string     `json:"manuel_durum"`
	Status         string     `json:"durum"`
}

// Assess computes the full risk record of a road (legacy yolRiski). road.Status is the manual status.
func (r Rules) Assess(road model.Road, weather *Weather, hour int) (RoadRisk, error) {
	s, err := r.ScoreRoad(road, weather, hour)
	if err != nil {
		return RoadRisk{}, err
	}
	computed := r.StatusFromScore(s.Total)
	return RoadRisk{
		Score:          s.Total,
		Components:     s.Components,
		Reasons:        r.Explain(road, weather, s.Components),
		ComputedStatus: computed,
		ManualStatus:   road.Status,
		Status:         EffectiveStatus(road.Status, computed),
	}, nil
}

// Assess uses the official rules.
func Assess(road model.Road, weather *Weather, hour int) (RoadRisk, error) {
	return officialRules.Assess(road, weather, hour)
}

// RoadRiskRecord is one road's API record at an hour: road info + weather + risk
// (legacy riskKaydi). It serializes exactly like the legacy objects.
type RoadRiskRecord struct {
	ID            string   `json:"id"`
	Start         string   `json:"baslangic"`
	End           string   `json:"bitis"`
	StartName     string   `json:"baslangic_ad"`
	EndName       string   `json:"bitis_ad"`
	Type          string   `json:"tip"`
	LengthKm      float64  `json:"uzunluk_km"`
	MaxAltitudeM  int      `json:"en_yuksek_rakim_m"`
	WeatherRegion string   `json:"hava_bolgesi"`
	Weather       *Weather `json:"hava"`
	RoadRisk
}

// NewRoadRiskRecord builds the API record of a road at hour (hour = NoHour for none).
func NewRoadRiskRecord(road model.Road, weather *Weather, hour int) (RoadRiskRecord, error) {
	rr, err := Assess(road, weather, hour)
	if err != nil {
		return RoadRiskRecord{}, err
	}
	return RoadRiskRecord{
		ID: road.ID, Start: road.Start, End: road.End, StartName: road.StartName, EndName: road.EndName,
		Type: road.Type, LengthKm: road.LengthKm, MaxAltitudeM: road.MaxAltitudeM,
		WeatherRegion: road.WeatherRegion, Weather: weather, RoadRisk: rr,
	}, nil
}

// StatusCounts is a count per status (legacy durumSayimi); absent statuses are 0.
type StatusCounts struct {
	Open   int `json:"acik"`
	Risky  int `json:"riskli"`
	Closed int `json:"kapali"`
}

// CountStatuses counts statuses; unknown values are ignored.
func CountStatuses(statuses []string) StatusCounts {
	var c StatusCounts
	for _, s := range statuses {
		switch s {
		case model.StatusOpen:
			c.Open++
		case model.StatusRisky:
			c.Risky++
		case model.StatusClosed:
			c.Closed++
		}
	}
	return c
}
