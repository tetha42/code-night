// Package intent turns a Turkish operator question into a structured request
// (intent, hour, source settlement, vehicle, road ids). It is a port of the
// legacy frontend/js/ajan/cozumle.js and, like it, NEVER produces numbers
// about roads or routes: it only says what the question asks for. Costs,
// scores and statuses always come from the core engine.
package intent

import (
	"encoding/json"

	"github.com/tetha42/code-night/backend/internal/agent/language"
)

// Intent names (legacy NIYETLER).
const (
	Route            = "rota"
	RoadStatus       = "yol_durumu"
	ClosedRoads      = "kapali_yollar"
	UnreachableVills = "ulasilamayan_koyler"
	Unclear          = "anlasilamadi"
)

// Vehicle types (legacy ARAC_TIPLERI).
const (
	Vehicle4x4      = "4x4"
	VehicleStandard = "standart"
)

// Resolution methods.
const (
	MethodRule = "kural"
	MethodLLM  = "yapay_zeka"
)

// Intents lists the valid intents.
var Intents = []string{Route, RoadStatus, ClosedRoads, UnreachableVills, Unclear}

// VehicleTypes lists the valid vehicle types.
var VehicleTypes = []string{Vehicle4x4, VehicleStandard}

// ExampleQuestion is the canonical sample question (ORNEK_SORU).
const ExampleQuestion = "Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider, hangi yoldan?"

// Place is a settlement reference {id, ad}.
type Place struct {
	ID   string `json:"id"`
	Name string `json:"ad"`
}

// Road is the minimum road information the resolver needs (endpoints).
type Road struct {
	ID    string `json:"id"`
	Start string `json:"baslangic"`
	End   string `json:"bitis"`
}

// Context is everything Resolve needs besides the question.
type Context struct {
	Settlements []language.Settlement
	Roads       []Road
	DefaultHour *int // hour currently selected in the UI, if any
}

// Resolution is the structured meaning of a question. JSON keys match the
// legacy agent contract; slices are never nil so they marshal as [].
type Resolution struct {
	Intent          string   `json:"niyet"`
	RequestedIntent *string  `json:"istenen_niyet"`
	Hour            *int     `json:"saat"`
	HourText        *string  `json:"saat_metni"`
	Source          *Place   `json:"kaynak"`
	Target          *Place   `json:"hedef"`
	Vehicle         string   `json:"arac"`
	RoadID          *string  `json:"yol"`
	RoadIDs         []string `json:"yollar"`
	Assumptions     []string `json:"varsayimlar"`
	Missing         []string `json:"eksik"`
	Method          string   `json:"yontem"`
}

// UnmarshalJSON makes absent slices non-nil so a decoded Resolution behaves
// like the JS object (callers range over them freely).
func (r *Resolution) UnmarshalJSON(data []byte) error {
	type plain Resolution
	var p plain
	if err := json.Unmarshal(data, &p); err != nil {
		return err
	}
	*r = Resolution(p)
	r.normalize()
	return nil
}

func (r *Resolution) normalize() {
	if r.RoadIDs == nil {
		r.RoadIDs = []string{}
	}
	if r.Assumptions == nil {
		r.Assumptions = []string{}
	}
	if r.Missing == nil {
		r.Missing = []string{}
	}
}

// HourText formats an hour as "10:00" (saatMetni).
func HourText(hour int) string { return language.Pad2(hour) + ":00" }

func strPtr(s string) *string { return &s }
