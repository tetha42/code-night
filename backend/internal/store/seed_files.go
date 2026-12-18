package store

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/tetha42/code-night/backend/internal/model"
	"github.com/tetha42/code-night/backend/internal/risk"
	"github.com/tetha42/code-night/backend/internal/seedaudit"
)

// Seed file names inside SeedOptions.Dir.
const (
	settlementsFile = "yerlesimler.json"
	roadsFile       = "yollar.json"
	weatherFile     = "hava.json"
)

// seedSettlement is one entry of yerlesimler.json (centers and villages share the shape).
type seedSettlement struct {
	ID          string  `json:"id"`
	Name        string  `json:"ad"`
	District    string  `json:"ilce"`
	AltitudeM   int     `json:"rakim_m"`
	Lat         float64 `json:"lat"`
	Lon         float64 `json:"lon"`
	HasHospital bool    `json:"hastane"`
	Population  *int    `json:"nufus"`
	Kind        string  `json:"-"`
}

// seedRoad is one entry of yollar.json.
type seedRoad struct {
	ID            string  `json:"id"`
	Start         string  `json:"baslangic"`
	End           string  `json:"bitis"`
	LengthKm      float64 `json:"uzunluk_km"`
	Type          string  `json:"tip"`
	MaxAltitudeM  int     `json:"en_yuksek_rakim_m"`
	WeatherRegion string  `json:"hava_bolgesi"`
	Status        string  `json:"durum"`
}

// readJSONFile parses a JSON file, tolerating a UTF-8 BOM.
func readJSONFile(dir, name string, into any) error {
	raw, err := os.ReadFile(filepath.Join(dir, name))
	if err != nil {
		return err
	}
	if err := json.Unmarshal(bytes.TrimPrefix(raw, []byte("\xef\xbb\xbf")), into); err != nil {
		return fmt.Errorf("%s okunamadı: %w", name, err)
	}
	return nil
}

// readSettlementsAndRoads loads and fully validates yerlesimler.json + yollar.json
// (legacy tohumDogrula): bad data must never reach the database.
func readSettlementsAndRoads(dir string) ([]seedSettlement, []seedRoad, error) {
	// Gate: the shared seed audit (same rules as cmd/seed-data-audit) must pass first.
	settlementsRaw, err := os.ReadFile(filepath.Join(dir, settlementsFile))
	if err != nil {
		return nil, nil, err
	}
	roadsRaw, err := os.ReadFile(filepath.Join(dir, roadsFile))
	if err != nil {
		return nil, nil, err
	}
	if err := seedaudit.AuditBytes(settlementsRaw, roadsRaw).Err(); err != nil {
		return nil, nil, err
	}
	var file struct {
		Centers  []seedSettlement `json:"merkezler"`
		Villages []seedSettlement `json:"koyler"`
	}
	if err := readJSONFile(dir, settlementsFile, &file); err != nil {
		return nil, nil, err
	}
	var roads []seedRoad
	if err := readJSONFile(dir, roadsFile, &roads); err != nil {
		return nil, nil, err
	}
	settlements := make([]seedSettlement, 0, len(file.Centers)+len(file.Villages))
	for _, c := range file.Centers {
		c.Kind = model.KindCenter
		settlements = append(settlements, c)
	}
	for _, v := range file.Villages {
		v.Kind = model.KindVillage
		settlements = append(settlements, v)
	}
	if err := validateSeed(settlements, roads); err != nil {
		return nil, nil, err
	}
	return settlements, roads, nil
}

func validateSeed(settlements []seedSettlement, roads []seedRoad) error {
	ids := make(map[string]struct{}, len(settlements))
	for _, s := range settlements {
		if s.ID == "" || s.Name == "" {
			raw, _ := json.Marshal(s)
			return fmt.Errorf("Yerleşimde id/ad eksik: %s", raw)
		}
		if strings.TrimSpace(s.District) == "" {
			return fmt.Errorf("Yerleşim %s için ilçe eksik", s.ID)
		}
		if _, dup := ids[s.ID]; dup {
			return fmt.Errorf("Tekrarlanan yerleşim id: %s", s.ID)
		}
		ids[s.ID] = struct{}{}
	}
	roadIDs := make(map[string]struct{}, len(roads))
	for _, r := range roads {
		if r.ID == "" {
			return errors.New("Yolda id eksik")
		}
		if _, dup := roadIDs[r.ID]; dup {
			return fmt.Errorf("Tekrarlanan yol id: %s", r.ID)
		}
		roadIDs[r.ID] = struct{}{}
		_, startOK := ids[r.Start]
		_, endOK := ids[r.End]
		if !startOK || !endOK {
			return fmt.Errorf("Yol %s bilinmeyen yerleşime bağlı: %s → %s", r.ID, r.Start, r.End)
		}
		if !model.ValidStatus(r.Status) {
			return fmt.Errorf("Yol %s geçersiz durum: %s", r.ID, r.Status)
		}
		if !validRoadType(r.Type) {
			return fmt.Errorf("Yol %s geçersiz tip: %s", r.ID, r.Type)
		}
		if strings.TrimSpace(r.WeatherRegion) == "" {
			return fmt.Errorf("Yol %s için hava_bolgesi eksik", r.ID)
		}
	}
	return nil
}

func validRoadType(t string) bool {
	for _, v := range model.RoadTypes {
		if v == t {
			return true
		}
	}
	return false
}

// readWeather loads and validates hava.json via risk.ParseWeatherFile (legacy
// havaDosyasiCoz). A missing file returns (nil, nil); a bad record fails the whole
// file so nothing is written.
func readWeather(dir string) ([]model.WeatherRecord, error) {
	raw, err := os.ReadFile(filepath.Join(dir, weatherFile))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return risk.ParseWeatherFile(bytes.TrimPrefix(raw, []byte("\xef\xbb\xbf")))
}
