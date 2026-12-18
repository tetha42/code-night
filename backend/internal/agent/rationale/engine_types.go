// Package rationale writes the human-readable answer and justification from the
// core engine's numbers (template based, port of frontend/js/ajan/gerekce.js)
// and verifies that any text — especially LLM text — contains no number or id
// the engine did not provide. It never computes a number: it only formats.
package rationale

import (
	"encoding/json"
	"fmt"

	"github.com/tetha42/code-night/backend/internal/agent/intent"
)

// Weather data states (legacy havaDurumu.tur).
const (
	WeatherCurrent   = "guncel"
	WeatherLastKnown = "son_bilinen"
	WeatherNone      = "yok"
)

// WeatherState tells how fresh the weather behind the engine answer is.
type WeatherState struct {
	Kind          string `json:"tur"`
	DataHour      *int   `json:"veri_saati,omitempty"`
	RequestedHour *int   `json:"istenen_saat,omitempty"`
	ReceivedAt    string `json:"alindi,omitempty"` // ISO 8601
	NowMillis     *int64 `json:"simdi,omitempty"`  // clock override (tests); default time.Now
	Reason        string `json:"neden,omitempty"`
}

// RoadRisk is one road record of the core engine ({@code /ic/risk} and rota evidence).
type RoadRisk struct {
	ID             string   `json:"id"`
	Start          string   `json:"baslangic"`
	End            string   `json:"bitis"`
	StartName      string   `json:"baslangic_ad"`
	EndName        string   `json:"bitis_ad"`
	LengthKm       float64  `json:"uzunluk_km"`
	Type           string   `json:"tip"`
	Score          float64  `json:"skor"`
	Reasons        []string `json:"gerekceler"`
	ManualStatus   string   `json:"manuel_durum"`
	ComputedStatus string   `json:"hesaplanan_durum"`
	Status         string   `json:"durum"`
	ObstacleCause  string   `json:"neden"` // "sinirda" | "ideal_rotada" (route obstacles only)
}

// RouteStep is one leg of a route ({@code adimlar}).
type RouteStep struct {
	Road       string   `json:"yol"`
	From       string   `json:"nereden"`
	LengthKm   float64  `json:"uzunluk_km"`
	Multiplier float64  `json:"carpan"`
	Cost       *float64 `json:"maliyet"`
}

// NamedPlace is {id, ad}.
type NamedPlace = intent.Place

// OtherHospital is a runner-up hospital of the route answer.
type OtherHospital struct {
	ID    string   `json:"id"`
	Name  string   `json:"ad"`
	Cost  *float64 `json:"maliyet"`
	Roads []string `json:"yollar"`
}

// BlockingRoad is a road that cuts the reachable region ({@code engelleyen_yollar}).
type BlockingRoad struct {
	ID     string `json:"id"`
	Status string `json:"durum"`
}

// IdealRoute is the route if every road were open.
type IdealRoute struct {
	Target  NamedPlace `json:"hedef"`
	TotalKm *float64   `json:"toplam_km"`
	Roads   []string   `json:"yollar"`
}

// RouteEvidence is {@code gerekce_verisi}. Obstacles == nil means the field was absent.
type RouteEvidence struct {
	RouteRoads []RoadRisk  `json:"rota_yollari"`
	Ideal      *IdealRoute `json:"ideal"`
	Obstacles  []RoadRisk  `json:"engeller"`
}

// RouteAnswer is the POST /ic/rota response.
type RouteAnswer struct {
	Reachable      bool            `json:"ulasilabilir"`
	Source         *NamedPlace     `json:"kaynak"`
	Hour           *int            `json:"saat"`
	Vehicle        string          `json:"arac"`
	Target         *NamedPlace     `json:"hedef"`
	Cost           *float64        `json:"maliyet"`
	TotalKm        *float64        `json:"toplam_km"`
	Roads          []string        `json:"yollar"`
	Steps          []RouteStep     `json:"adimlar"`
	OtherHospitals []OtherHospital `json:"diger_hastaneler"`
	BlockingRoads  []BlockingRoad  `json:"engelleyen_yollar"`
	Evidence       *RouteEvidence  `json:"gerekce_verisi"`
}

// StatusCounts is {@code sayilar}; nil fields were absent.
type StatusCounts struct {
	Closed *float64 `json:"kapali"`
	Risky  *float64 `json:"riskli"`
	Open   *float64 `json:"acik"`
}

// RiskAnswer is the POST /ic/risk response.
type RiskAnswer struct {
	Hour   *int          `json:"saat"`
	Roads  []RoadRisk    `json:"yollar"`
	Counts *StatusCounts `json:"sayilar"`
}

// Village is one entry of the POST /ic/koyler response.
type Village struct {
	ID         string   `json:"id"`
	Name       string   `json:"ad"`
	District   string   `json:"ilce"`
	Population *float64 `json:"nufus"`
	Reachable  bool     `json:"ulasilabilir"`
}

// VillageSummary is {@code ozet}; nil fields were absent.
type VillageSummary struct {
	Total          *float64 `json:"toplam"`
	Unreachable    *float64 `json:"ulasilamayan"`
	UnreachablePop *float64 `json:"ulasilamayan_nufus"`
}

// VillagesAnswer is the POST /ic/koyler response.
type VillagesAnswer struct {
	Hour     *int            `json:"saat"`
	Vehicle  string          `json:"arac"`
	Villages []Village       `json:"koyler"`
	Summary  *VillageSummary `json:"ozet"`
}

// Engine carries the core answers the writer needs; fill the one(s) for the intent:
// rota → Route · yol_durumu/kapali_yollar → Risk · ulasilamayan_koyler → Villages (+ Risk for border roads).
type Engine struct {
	Route    *RouteAnswer
	Risk     *RiskAnswer
	Villages *VillagesAnswer
}

// EngineFromJSON decodes the raw core response(s) for an intent. For
// ulasilamayan_koyler pass either the wrapper {"koyler": {...}, "risk": {...}}
// or the bare /ic/koyler response.
func EngineFromJSON(kind string, raw []byte) (Engine, error) {
	var e Engine
	switch kind {
	case intent.Route:
		e.Route = new(RouteAnswer)
		return e, json.Unmarshal(raw, e.Route)
	case intent.RoadStatus, intent.ClosedRoads:
		e.Risk = new(RiskAnswer)
		return e, json.Unmarshal(raw, e.Risk)
	case intent.UnreachableVills:
		var probe struct {
			Villages json.RawMessage `json:"koyler"`
			Risk     *RiskAnswer     `json:"risk"`
		}
		if err := json.Unmarshal(raw, &probe); err != nil {
			return e, err
		}
		e.Villages, e.Risk = new(VillagesAnswer), probe.Risk
		if len(probe.Villages) > 0 && probe.Villages[0] == '{' { // wrapper
			return e, json.Unmarshal(probe.Villages, e.Villages)
		}
		return e, json.Unmarshal(raw, e.Villages)
	}
	return e, fmt.Errorf("no engine answer is used for intent %q", kind)
}

// Answer is the written reply: sentence, route ids and justification lines.
type Answer struct {
	Text      string   `json:"cevap"`
	Route     []string `json:"rota"`
	Rationale []string `json:"gerekce"`
}
