package intent

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/tetha42/code-night/backend/internal/agent/language"
)

// ModelOutputError describes why an LLM output was rejected; the caller falls
// back to the rule-based Resolve.
type ModelOutputError struct{ Reason string }

func (e *ModelOutputError) Error() string { return e.Reason }

// jsonText mimics JSON.stringify for error messages ("undefined" when absent).
func jsonText(raw map[string]any, key string) string {
	value, present := raw[key]
	if !present {
		return "undefined"
	}
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if enc.Encode(value) != nil {
		return "undefined"
	}
	text := strings.TrimSuffix(buf.String(), "\n")
	return strings.NewReplacer(`\u2028`, "\u2028", `\u2029`, "\u2029").Replace(text)
}

// isBlank is the legacy `bos()`: null, absent, "" or -1 mean "not provided".
func isBlank(v any) bool {
	switch t := v.(type) {
	case nil:
		return true
	case string:
		return t == ""
	case float64:
		return t == -1
	}
	return false
}

// BuildFromModelJSON validates an LLM answer given as JSON text.
func BuildFromModelJSON(data []byte, ctx Context) (Resolution, error) {
	var raw any
	if err := json.Unmarshal(data, &raw); err != nil {
		return Resolution{}, &ModelOutputError{"nesne değil"}
	}
	return BuildFromModel(raw, ctx)
}

// BuildFromModel validates the LLM output {niyet, saat, kaynak_id, arac, yol_id}
// (decoded JSON, i.e. map[string]any) against the real lists and converts it to
// the same Resolution shape as Resolve. Invented ids or hours outside 0–23 are
// errors. Port of cozumlemeKur.
func BuildFromModel(raw any, ctx Context) (Resolution, error) {
	obj, ok := raw.(map[string]any)
	if !ok {
		return Resolution{}, &ModelOutputError{"nesne değil"}
	}
	kind, _ := obj["niyet"].(string)
	if !slices.Contains(Intents, kind) {
		return Resolution{}, &ModelOutputError{"bilinmeyen niyet: " + jsonText(obj, "niyet")}
	}
	if kind == Unclear {
		res := Resolution{Intent: Unclear, Vehicle: Vehicle4x4, Missing: []string{"ne sorulduğu"}, Method: MethodLLM}
		res.normalize()
		return res, nil
	}
	hourRaw, vehicleRaw := obj["saat"], obj["arac"]
	sourceRaw, roadRaw := obj["kaynak_id"], obj["yol_id"]

	if !isBlank(hourRaw) {
		f, isNum := hourRaw.(float64)
		if !isNum || f != math.Trunc(f) || f < 0 || f > 23 {
			return Resolution{}, &ModelOutputError{"geçersiz saat: " + jsonText(obj, "saat")}
		}
	}
	vehicle, _ := vehicleRaw.(string)
	if !isBlank(vehicleRaw) && !slices.Contains(VehicleTypes, vehicle) {
		return Resolution{}, &ModelOutputError{"geçersiz araç: " + jsonText(obj, "arac")}
	}
	var place *language.Settlement
	if !isBlank(sourceRaw) {
		id, _ := sourceRaw.(string)
		for i := range ctx.Settlements {
			if _, isStr := sourceRaw.(string); isStr && ctx.Settlements[i].ID == id {
				place = &ctx.Settlements[i]
				break
			}
		}
		if place == nil {
			return Resolution{}, &ModelOutputError{"listede olmayan yerleşim: " + jsonText(obj, "kaynak_id")}
		}
	}
	var road *Road
	if !isBlank(roadRaw) {
		id, isStr := roadRaw.(string)
		for i := range ctx.Roads {
			if isStr && ctx.Roads[i].ID == id {
				road = &ctx.Roads[i]
				break
			}
		}
		if road == nil {
			return Resolution{}, &ModelOutputError{"listede olmayan yol: " + jsonText(obj, "yol_id")}
		}
	}
	if kind == Route && place == nil {
		return Resolution{}, &ModelOutputError{"rota niyeti ama kaynak yok"}
	}
	if kind == RoadStatus && road == nil {
		return Resolution{}, &ModelOutputError{"yol_durumu niyeti ama yol yok"}
	}

	assumptions, missing := []string{}, []string{}
	var hour *int
	if !isBlank(hourRaw) {
		h := int(hourRaw.(float64))
		hour = &h
	} else if validHour(ctx.DefaultHour) {
		h := *ctx.DefaultHour
		hour = &h
		assumptions = append(assumptions, fmt.Sprintf("Soruda saat yok: seçili saat %s kullanıldı.", HourText(h)))
	} else {
		missing = append(missing, `saat (ör. "saat 10:00'da")`)
	}
	if (kind == Route || kind == UnreachableVills) && isBlank(vehicleRaw) {
		assumptions = append(assumptions, "Araç belirtilmedi: ambulans (4x4) varsayıldı.")
	}
	if isBlank(vehicleRaw) {
		vehicle = Vehicle4x4
	}
	res := Resolution{Intent: kind, Hour: hour, Vehicle: vehicle, Assumptions: assumptions, Missing: missing, Method: MethodLLM}
	if hour != nil {
		res.HourText = strPtr(HourText(*hour))
	}
	if place != nil {
		res.Source = &Place{place.ID, place.Name}
	}
	if road != nil {
		res.RoadID = strPtr(road.ID)
		res.RoadIDs = []string{road.ID}
	}
	return finish(res), nil
}

// Diff lists the fields where two resolutions disagree (cozumlemeFarki), used
// to log LLM-vs-rule differences.
func Diff(a, b *Resolution) []string {
	diff := []string{}
	get := func(r *Resolution) (string, string, string, string, string) {
		if r == nil {
			return "", "", "", "", ""
		}
		hour, road, source := "", "", ""
		if r.Hour != nil {
			hour = fmt.Sprint(*r.Hour)
		}
		if r.RoadID != nil {
			road = "\x00" + *r.RoadID
		}
		if r.Source != nil {
			source = "\x00" + r.Source.ID
		}
		return r.Intent, hour, r.Vehicle, road, source
	}
	ai, ah, av, ar, as := get(a)
	bi, bh, bv, br, bs := get(b)
	if ai != bi {
		diff = append(diff, "niyet")
	}
	if ah != bh {
		diff = append(diff, "saat")
	}
	if av != bv {
		diff = append(diff, "arac")
	}
	if ar != br {
		diff = append(diff, "yol")
	}
	if as != bs {
		diff = append(diff, "kaynak")
	}
	return diff
}

// HelpText is the answer for an unclear question: what is missing plus examples (yardimMetni).
func HelpText(res Resolution) string {
	missing := strings.Join(res.Missing, "; ")
	prefix := "Soru anlaşılamadı"
	if missing != "" {
		prefix += " — eksik: " + missing
	}
	return prefix + `. Örnek: "` + ExampleQuestion + `" · "Y12 saat 5'te açık mı?" · "Saat 7'de hangi yollar kapalı?" · ` +
		`"Saat 3'te standart araçla hangi köyler hastaneye ulaşamıyor?"`
}
