package intent

import (
	"fmt"
	"regexp"
	"slices"

	"github.com/tetha42/code-night/backend/internal/agent/language"
)

// Vehicle detection ---------------------------------------------------------

var (
	fourWheelPattern = language.MustJSRegexp(`\b(ambulans\w*|4\s*x\s*4|4wd|arazi\s+arac\w*|dort\s+ceker\w*|cekici)\b`)
	standardPattern  = language.MustJSRegexp(`\b(standart\w*|binek\w*|otomobil\w*|araba\w*|taksi\w*|sedan\w*|normal\s+arac\w*|hafif\s+arac\w*)\b`)
)

// VehicleResult is the outcome of FindVehicle. Assumption is empty when none.
type VehicleResult struct {
	Vehicle    string
	Assumption string
}

// FindVehicle detects the vehicle in simplified text (aracBul). Defaults to 4x4.
func FindVehicle(simple string) VehicleResult {
	four := fourWheelPattern.FindStringSubmatch(simple)
	standard := standardPattern.FindStringSubmatch(simple)
	switch {
	case four != nil && standard != nil:
		return VehicleResult{Vehicle4x4, fmt.Sprintf(`Soruda hem "%s" hem "%s" geçiyor; 4x4 (ambulans) esas alındı.`, four[1], standard[1])}
	case four != nil:
		return VehicleResult{Vehicle4x4, ""}
	case standard != nil:
		return VehicleResult{VehicleStandard, ""}
	}
	return VehicleResult{Vehicle4x4, "Araç belirtilmedi: ambulans (4x4) varsayıldı."}
}

// Road id detection -----------------------------------------------------------

var (
	roadLetterPattern = language.MustJSRegexp(`y\s?-?\s?(\d{1,2})(?:[^0-9]|$)`)
	roadNumberPattern = language.MustJSRegexp(`(?:^|[^0-9])(\d{1,2})\s*(?:numarali|nolu|no|numara)\s*(?:yol|yolu)`)
)

func isAlnumByte(b byte) bool { return b >= 'a' && b <= 'z' || b >= '0' && b <= '9' }

// FindRoadIDs finds "Y12", "y 12", "Y-12", "12 numaralı yol" → ["Y12"] (yolKimlikleriBul).
func FindRoadIDs(simple string) []string {
	found := []string{}
	add := func(digits string) {
		n := 0
		for _, c := range digits {
			n = n*10 + int(c-'0')
		}
		id := fmt.Sprintf("Y%02d", n)
		if !slices.Contains(found, id) {
			found = append(found, id)
		}
	}
	// JS: /(?:^|[^a-z0-9])y\s?-?\s?(\d{1,2})(?![0-9])/g — lookahead and the
	// preceding-character rule are applied by hand to keep match positions equal.
	pos := 0
	for pos < len(simple) {
		loc := roadLetterPattern.FindStringSubmatchIndex(simple[pos:])
		if loc == nil {
			break
		}
		start := pos + loc[0]
		if start > 0 && isAlnumByte(simple[start-1]) {
			pos = start + 1
			continue
		}
		add(simple[pos+loc[2] : pos+loc[3]])
		pos += loc[3]
	}
	for _, m := range roadNumberPattern.FindAllStringSubmatch(simple, -1) {
		add(m[1])
	}
	return found
}

// Intent markers (on simplified text) -------------------------------------------

var (
	villagePluralPattern = language.MustJSRegexp(`\b(koyler\w*|koylerin\w*|hangi\s+koy\w*|kac\s+koy\w*|koy\s+sayisi)\b`)
	isolatedPattern      = language.MustJSRegexp(`(ulasa?ma|ulasilama|ulasim\w*\s+(yok|kes)|erisema|erisileme|mahsur|izole|kopuk|baglantisi\s+kes|kesik|tecrit|hastanesiz)`)
	roadPluralPattern    = language.MustJSRegexp(`\b(yollar\w*|hangi\s+yol|kac\s+yol)\b`)
	statusWordPattern    = regexp.MustCompile(`(kapali|kapanan|kapanmis|kapandi|riskli|acik|durum|gecilmez|gecilemez|trafige)`)
	routeWordPattern     = language.MustJSRegexp(`(hastane|ambulans|rota|guzergah|gider|gidebilir|gitmek|gitsin|gidilir|ulas|sevk|nakil|\btasi|en\s+yakin|nasil\s+(?:gid|ulas|gel|var)|cikarsa|cikar\b|yola\s+cik|hangi\s+yoldan|yetis)`)
	roadQuestionPattern  = language.MustJSRegexp(`\byol(u|un|da|lari)?\b[^\n\r\x{2028}\x{2029}]*(acik\s*mi|kapali\s*mi|riskli\s*mi|acikmi|kapalimi|risklimi|durum|gecilir|gecebilir|kullanilabilir|guvenli)`)
	hospitalPattern      = regexp.MustCompile(`hastane`)
)

func roadsTouching(roads []Road, id string) []string {
	out := []string{}
	for _, r := range roads {
		if r.Start == id || r.End == id {
			out = append(out, r.ID)
		}
	}
	return out
}

func roadsBetween(roads []Road, a, b string) []string {
	out := []string{}
	for _, r := range roads {
		if (r.Start == a && r.End == b) || (r.Start == b && r.End == a) {
			out = append(out, r.ID)
		}
	}
	return out
}

// finish marks the resolution unclear when something required is missing.
func finish(r Resolution) Resolution {
	requested := r.Intent
	r.RequestedIntent = &requested
	if len(r.Missing) > 0 {
		r.Intent = Unclear
	}
	r.normalize()
	return r
}

func validHour(h *int) bool { return h != nil && *h >= 0 && *h <= 23 }

// pickHour takes the hour from the question, else from the UI-selected hour.
func pickHour(simple string, defaultHour *int, assumptions, missing *[]string) *int {
	found := language.FindHour(simple)
	*assumptions = append(*assumptions, found.Assumptions...)
	if found.Error != "" {
		*missing = append(*missing, found.Error+" (0–23 arası tam saat yazın).")
		return nil
	}
	if found.Hour != nil {
		return found.Hour
	}
	if validHour(defaultHour) {
		*assumptions = append(*assumptions, fmt.Sprintf("Soruda saat yok: seçili saat %s kullanıldı.", HourText(*defaultHour)))
		h := *defaultHour
		return &h
	}
	*missing = append(*missing, `saat (ör. "saat 10:00'da")`)
	return nil
}

// pickSource: the "-dan/-den" settlement; else the first without "-e"; else the first.
func pickSource(places []language.SettlementMatch) *language.SettlementMatch {
	for i := range places {
		if places[i].Ablative {
			return &places[i]
		}
	}
	for i := range places {
		if !places[i].Dative {
			return &places[i]
		}
	}
	if len(places) > 0 {
		return &places[0]
	}
	return nil
}

func anyExact(places []language.SettlementMatch) bool {
	for _, p := range places {
		if p.Distance == 0 {
			return true
		}
	}
	return false
}

// Resolve is the rule-based question parser (soruCozumle).
func Resolve(question string, ctx Context) Resolution {
	simple := language.Simplify(question)
	assumptions, missing := []string{}, []string{}
	places := language.FindSettlements(simple, ctx.Settlements)
	roadIDs := FindRoadIDs(simple)
	knownRoads := map[string]bool{}
	for _, r := range ctx.Roads {
		knownRoads[r.ID] = true
	}
	vehicle := FindVehicle(simple)
	sourceCandidate := pickSource(places)

	villages := villagePluralPattern.MatchString(simple) && (isolatedPattern.MatchString(simple) || hospitalPattern.MatchString(simple))
	routeLike := len(places) > 0 && (routeWordPattern.MatchString(simple) || (sourceCandidate != nil && sourceCandidate.Ablative))
	roadsPlural := roadPluralPattern.MatchString(simple) && statusWordPattern.MatchString(simple)

	var kind string
	switch {
	case villages:
		kind = UnreachableVills
	case len(roadIDs) > 0 && !(routeLike && sourceCandidate != nil && sourceCandidate.Ablative):
		kind = RoadStatus
	case roadsPlural && !routeLike:
		if len(places) > 0 {
			kind = RoadStatus
		} else {
			kind = ClosedRoads
		}
	case routeLike:
		kind = Route
	case len(places) > 0 && roadQuestionPattern.MatchString(simple):
		kind = RoadStatus
	case anyExact(places):
		kind = Route
		assumptions = append(assumptions, "Soru rota sorusu olarak yorumlandı (en yakın hastane).")
	case routeWordPattern.MatchString(simple):
		kind = Route
	default:
		kind = Unclear
	}

	res := Resolution{Intent: kind, Vehicle: vehicle.Vehicle, Method: MethodRule}
	if kind == Unclear {
		missing = append(missing, "ne sorulduğu (rota, yol durumu, kapalı yollar ya da ulaşılamayan köyler)")
		res.Assumptions, res.Missing = assumptions, missing
		res.normalize()
		return res
	}

	res.Hour = pickHour(simple, ctx.DefaultHour, &assumptions, &missing)
	if res.Hour != nil {
		res.HourText = strPtr(HourText(*res.Hour))
	}
	if (kind == Route || kind == UnreachableVills) && vehicle.Assumption != "" {
		assumptions = append(assumptions, vehicle.Assumption)
	}

	if kind == Route {
		resolveRouteSource(&res, places, sourceCandidate, &assumptions, &missing)
	}
	if kind == RoadStatus {
		resolveRoads(&res, places, roadIDs, knownRoads, ctx.Roads, &assumptions, &missing)
	}
	res.Assumptions, res.Missing = assumptions, missing
	return finish(res)
}

func resolveRouteSource(res *Resolution, places []language.SettlementMatch, source *language.SettlementMatch, assumptions, missing *[]string) {
	if source == nil {
		*missing = append(*missing, `çıkış yeri (ör. "Taşlıyamaç'tan")`)
		return
	}
	res.Source = &Place{source.ID, source.Name}
	if source.Distance != 0 {
		*assumptions = append(*assumptions, fmt.Sprintf(`"%s" → %s (%s) olarak anlaşıldı.`, source.Written, source.Name, source.ID))
	}
	for i := range places {
		if &places[i] == source {
			continue
		}
		res.Target = &Place{places[i].ID, places[i].Name}
		*assumptions = append(*assumptions, fmt.Sprintf("Soruda hedef olarak %s geçiyor; motor her zaman EN YAKIN hastaneyi seçer, "+
			"%s için ayrı rota hesaplanmadı.", places[i].Name, places[i].Name))
		break
	}
}

func resolveRoads(res *Resolution, places []language.SettlementMatch, roadIDs []string, known map[string]bool, roads []Road, assumptions, missing *[]string) {
	res.RoadIDs = []string{}
	switch {
	case len(roadIDs) > 0:
		var unknown []string
		if len(known) > 0 {
			for _, id := range roadIDs {
				if !known[id] {
					unknown = append(unknown, id)
				}
			}
		}
		for _, id := range unknown {
			*missing = append(*missing, fmt.Sprintf("geçerli yol kimliği (%s diye bir yol yok)", id))
		}
		for _, id := range roadIDs {
			if !slices.Contains(unknown, id) {
				res.RoadIDs = append(res.RoadIDs, id)
			}
		}
	case len(places) >= 2:
		a, b := places[0], places[1]
		res.RoadIDs = roadsBetween(roads, a.ID, b.ID)
		if len(res.RoadIDs) == 0 {
			*missing = append(*missing, fmt.Sprintf("doğrudan bağlı iki yer (%s ile %s arasında doğrudan yol yok; "+
				`rota için "%s'dan hangi hastaneye gidilir?" diye sorun)`, a.Name, b.Name, a.Name))
		}
	case len(places) == 1:
		res.RoadIDs = roadsTouching(roads, places[0].ID)
		*assumptions = append(*assumptions, fmt.Sprintf("%s yerleşimine bağlanan bütün yollar listelendi.", places[0].Name))
		if len(res.RoadIDs) == 0 {
			*missing = append(*missing, fmt.Sprintf("%s için yol bilgisi", places[0].Name))
		}
	}
	if len(res.RoadIDs) > 0 {
		first := res.RoadIDs[0]
		res.RoadID = &first
	}
	if res.RoadID == nil && len(*missing) == 0 {
		*missing = append(*missing, `yol kimliği (ör. "Y12") ya da iki yer adı`)
	}
}
