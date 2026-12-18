// Package model holds the shared domain types of Kış Kalkanı (Bitlis winter-road
// decision support). JSON field names are the public API contract inherited from
// the legacy Node.js service and MUST NOT change: the frontend and the black-box
// contract tests depend on them byte for byte.
package model

// Road status values (legacy: DURUMLAR). Order matters: worse comes later.
const (
	StatusOpen   = "acik"
	StatusRisky  = "riskli"
	StatusClosed = "kapali"
)

// Statuses lists valid road statuses from best to worst.
var Statuses = []string{StatusOpen, StatusRisky, StatusClosed}

// Road surface types (legacy: TIPLER).
var RoadTypes = []string{"asfalt", "stabilize", "toprak"}

// Settlement kinds (legacy: TURLER).
const (
	KindCenter  = "merkez"
	KindVillage = "koy"
)

// Settlement is a district center (has hospital) or a village (has population).
type Settlement struct {
	ID          string  `json:"id"`
	Name        string  `json:"ad"`
	District    string  `json:"ilce"`
	Kind        string  `json:"tur"`
	AltitudeM   int     `json:"rakim_m"`
	Lat         float64 `json:"lat"`
	Lon         float64 `json:"lon"`
	HasHospital bool    `json:"hastane"`
	Population  *int    `json:"nufus"` // null for centers
}

// Road is a bidirectional road between two settlements. StartName/EndName are
// joined from settlements on every read (legacy YOL_SELECT).
type Road struct {
	ID            string  `json:"id"`
	Start         string  `json:"baslangic"`
	End           string  `json:"bitis"`
	StartName     string  `json:"baslangic_ad"`
	EndName       string  `json:"bitis_ad"`
	LengthKm      float64 `json:"uzunluk_km"`
	Type          string  `json:"tip"`
	MaxAltitudeM  int     `json:"en_yuksek_rakim_m"`
	WeatherRegion string  `json:"hava_bolgesi"`
	Status        string  `json:"durum"`
}

// HistoryEntry is one manual status change (legacy table durum_gecmisi).
// StartName/EndName are only filled by the global history listing.
type HistoryEntry struct {
	ID        int64  `json:"id"`
	RoadID    string `json:"yol_id"`
	Who       string `json:"kim"`
	When      string `json:"ne_zaman"` // ISO 8601 UTC with millis, e.g. 2026-12-17T19:45:00.000Z
	OldStatus string `json:"eski_durum"`
	NewStatus string `json:"yeni_durum"`
	Reason    string `json:"gerekce"`
	StartName string `json:"baslangic_ad,omitempty"`
	EndName   string `json:"bitis_ad,omitempty"`
}

// StatusChange is the input of a manual status update.
type StatusChange struct {
	Status string `json:"durum"`
	Who    string `json:"kim"`
	Reason string `json:"gerekce"`
}

// StatusUpdateResult is returned by a single status update.
type StatusUpdateResult struct {
	Road    Road         `json:"yol"`
	History HistoryEntry `json:"gecmis_kaydi"`
}

// WeatherRecord is one hourly weather row for a district (legacy table hava).
type WeatherRecord struct {
	District     string  `json:"ilce"`
	Hour         int     `json:"saat"`  // 0..23
	Time         string  `json:"zaman"` // as in the file, e.g. 2027-01-15T05:00
	SnowCm       float64 `json:"kar_cm"`
	WindKmh      float64 `json:"ruzgar_kmh"`
	TemperatureC float64 `json:"sicaklik_c"`
}

// Meta lists distinct filter values for UI menus.
type Meta struct {
	Districts      []string `json:"ilceler"`
	Statuses       []string `json:"durumlar"`
	RoadTypes      []string `json:"tipler"`
	WeatherRegions []string `json:"hava_bolgeleri"`
}

// Graph is the full node/edge list (legacy GET /api/graf).
type Graph struct {
	Nodes []Settlement `json:"dugumler"`
	Edges []Road       `json:"kenarlar"`
}

// ValidStatus reports whether s is a known road status.
func ValidStatus(s string) bool {
	for _, v := range Statuses {
		if v == s {
			return true
		}
	}
	return false
}

// HasHospitalOrCenter mirrors legacy graf.js `hastaneli`.
func (s Settlement) HasHospitalOrCenter() bool { return s.HasHospital || s.Kind == KindCenter }
