package risk

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"

	"github.com/tetha42/code-night/backend/internal/model"
)

var weatherTimePattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T(\d{2}):00(?::00)?$`)

// ParseWeatherRecord validates one raw hava.json row (decoded into `any`) and converts
// it to a model.WeatherRecord (legacy havaKaydiCoz). index is used in error messages.
func ParseWeatherRecord(raw any, index int) (model.WeatherRecord, error) {
	place := fmt.Sprintf("hava.json %d. kayıt", index)
	obj, ok := raw.(map[string]any)
	if !ok {
		return model.WeatherRecord{}, fmt.Errorf("%s: nesne değil.", place)
	}
	district, _ := obj["ilce"].(string)
	if trimJS(district) == "" {
		return model.WeatherRecord{}, fmt.Errorf(`%s: "ilce" eksik.`, place)
	}
	timeText, _ := obj["zaman"].(string)
	hour := -1
	if m := weatherTimePattern.FindStringSubmatch(timeText); m != nil {
		if h, ok := ParseHour(m[1]); ok {
			hour = h
		}
	}
	if hour < 0 {
		return model.WeatherRecord{}, fmt.Errorf(`%s: "zaman" YYYY-AA-GGTSS:00 biçiminde olmalı.`, place)
	}
	values := [3]float64{}
	for i, field := range []string{"kar_cm", "ruzgar_kmh", "sicaklik_c"} {
		n, ok := obj[field].(float64)
		if !ok || math.IsNaN(n) || math.IsInf(n, 0) {
			return model.WeatherRecord{}, fmt.Errorf(`%s: "%s" sayı olmalı.`, place, field)
		}
		values[i] = n
	}
	return model.WeatherRecord{
		District: trimJS(district), Hour: hour, Time: timeText,
		SnowCm: values[0], WindKmh: values[1], TemperatureC: values[2],
	}, nil
}

// ParseWeatherFile validates the whole hava.json: it must be an array and the same
// (district, hour) must not appear twice (legacy havaDosyasiCoz). Nothing is returned on error.
func ParseWeatherFile(data []byte) ([]model.WeatherRecord, error) {
	var rows any
	if err := json.Unmarshal(data, &rows); err != nil {
		return nil, fmt.Errorf("hava.json okunamadı: %w", err)
	}
	list, ok := rows.([]any)
	if !ok {
		return nil, errors.New("hava.json bir dizi olmalı.")
	}
	seen := make(map[string]bool, len(list))
	records := make([]model.WeatherRecord, 0, len(list))
	for i, raw := range list {
		rec, err := ParseWeatherRecord(raw, i)
		if err != nil {
			return nil, err
		}
		key := fmt.Sprintf("%s|%d", DistrictKey(rec.District), rec.Hour)
		if seen[key] {
			return nil, fmt.Errorf("hava.json %d. kayıt: %s %s tekrar ediyor.", i, rec.District, HourText(rec.Hour))
		}
		seen[key] = true
		records = append(records, rec)
	}
	return records, nil
}
