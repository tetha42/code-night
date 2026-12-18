package llm

import "fmt"

type obj = map[string]any

func asMap(v any) obj {
	m, _ := v.(map[string]any)
	return m
}

func asList(v any) []any {
	l, _ := v.([]any)
	return l
}

// pick copies the listed keys that exist in src (JS drops undefined fields).
func pick(src obj, keys ...string) obj {
	out := obj{}
	for _, k := range keys {
		if v, ok := src[k]; ok {
			out[k] = v
		}
	}
	return out
}

func endpoints(road obj) string {
	start, end := road["baslangic_ad"], road["bitis_ad"]
	if start == nil {
		start = road["baslangic"]
	}
	if end == nil {
		end = road["bitis"]
	}
	return fmt.Sprintf("%v–%v", start, end)
}

func roadBrief(v any) obj {
	road := asMap(v)
	out := pick(road, "id")
	out["uclar"] = endpoints(road)
	for k, val := range pick(road, "tip", "uzunluk_km", "skor", "gerekceler", "durum", "hesaplanan_durum", "manuel_durum", "neden") {
		out[k] = val
	}
	return out
}

func briefList(v any, keep func(obj) bool) []any {
	out := []any{}
	for _, item := range asList(v) {
		if keep == nil || keep(asMap(item)) {
			out = append(out, roadBrief(item))
		}
	}
	return out
}

// EngineSummary reduces the engine answer to what the model needs (short prompt,
// numbers untouched). engine is the decoded core answer; for the villages intent it
// is {"koyler": <koyler answer>, "risk": <risk answer>}.
func EngineSummary(intent string, engine any) any {
	m := asMap(engine)
	if m == nil {
		return nil
	}
	switch intent {
	case "rota":
		gv := asMap(m["gerekce_verisi"])
		others := asList(m["diger_hastaneler"])
		if len(others) > 2 {
			others = others[:2]
		}
		out := pick(m, "kaynak", "arac", "saat_metni", "ulasilabilir", "hedef", "maliyet", "toplam_km", "yollar", "adimlar")
		out["diger_hastaneler"] = others
		out["rota_yollari"] = briefList(gv["rota_yollari"], nil)
		out["engeller"] = briefList(gv["engeller"], nil)
		if ideal, ok := gv["ideal"]; ok {
			out["ideal"] = ideal
		} else {
			out["ideal"] = nil
		}
		return out
	case "ulasilamayan_koyler":
		villages, risk := asMap(m["koyler"]), asMap(m["risk"])
		cut := []any{}
		for _, k := range asList(villages["koyler"]) {
			if asMap(k)["ulasilabilir"] != true {
				cut = append(cut, k)
			}
		}
		return obj{
			"saat_metni":   villages["saat_metni"],
			"arac":         villages["arac"],
			"ozet":         villages["ozet"],
			"ulasilamayan": cut,
			"yollar":       briefList(risk["yollar"], func(r obj) bool { return r["durum"] != "acik" }),
		}
	}
	return obj{
		"saat_metni": m["saat_metni"],
		"sayilar":    m["sayilar"],
		"yollar": briefList(m["yollar"], func(r obj) bool {
			return intent != "kapali_yollar" || r["durum"] != "acik"
		}),
	}
}
