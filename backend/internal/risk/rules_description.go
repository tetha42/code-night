package risk

import (
	"fmt"
)

// StatusRanges is the readable score range per status.
type StatusRanges struct {
	Open   string `json:"acik"`
	Risky  string `json:"riskli"`
	Closed string `json:"kapali"`
}

// RulesDescription is the body of GET /api/risk/kurallar (legacy kurallarAciklamasi).
type RulesDescription struct {
	ScenarioDay  string       `json:"senaryo_gunu"`
	Points       Rules        `json:"puanlar"`
	ExtraRules   []string     `json:"ek_kurallar"`
	Status       StatusRanges `json:"durum"`
	ManualStatus []string     `json:"manuel_durum"`
}

// Describe renders the rule table in its readable form for the UI legend.
func (r Rules) Describe() RulesDescription {
	n, m := r.Night, r.Mud
	return RulesDescription{
		ScenarioDay: ScenarioDay,
		Points:      r,
		ExtraRules: []string{
			fmt.Sprintf("Gece: %s–%s arası (%s dahil, %s hariç) en yüksek rakımı %d m ve üzeri olan yollara +%d.",
				HourText(n.Start), HourText(n.End), HourText(n.Start), HourText(n.End), n.AltitudeAtLeast, n.Points),
			fmt.Sprintf("Çamur: %s yolda sıcaklık %s °C'nin üzerindeyse +%d.", m.RoadType, jsNumber(m.TemperatureAbove), m.Points),
		},
		Status: StatusRanges{
			Open:   fmt.Sprintf("0–%d puan", r.Thresholds.Risky-1),
			Risky:  fmt.Sprintf("%d–%d puan", r.Thresholds.Risky, r.Thresholds.Closed-1),
			Closed: fmt.Sprintf("%d puan ve üzeri", r.Thresholds.Closed),
		},
		ManualStatus: []string{
			"Elle kapali yapılan yol hava ne olursa olsun kapalıdır.",
			"Elle riskli işaretlenen yol, skoru ne olursa olsun en az riskli sayılır.",
		},
	}
}

// RulesDescriptionOfficial describes the official rules.
func RulesDescriptionOfficial() RulesDescription { return officialRules.Describe() }
