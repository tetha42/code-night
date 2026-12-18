package llm

import (
	"context"
	"fmt"
	"strings"

	"github.com/tetha42/code-night/backend/internal/model"
)

// Intents and vehicle types the model may answer with (mirror of the intent package).
var (
	Intents      = []string{"rota", "yol_durumu", "kapali_yollar", "ulasilamayan_koyler", "anlasilamadi"}
	VehicleTypes = []string{"4x4", "standart"}
)

// InterpretContext is what the model sees besides the question.
type InterpretContext struct {
	Settlements []model.Settlement
	Roads       []model.Road
	DefaultHour *int // hour selected in the UI, nil = none
}

var interpretSchema = map[string]any{
	"type": "object",
	"properties": map[string]any{
		"niyet":     map[string]any{"type": "string", "enum": Intents},
		"saat":      map[string]any{"type": "integer", "description": "0-23; soruda saat yoksa -1"},
		"kaynak_id": map[string]any{"type": "string", "description": "Listedeki yerleşim kimliği; yoksa boş metin"},
		"arac":      map[string]any{"type": "string", "enum": append(append([]string{}, VehicleTypes...), "")},
		"yol_id":    map[string]any{"type": "string", "description": "Listedeki yol kimliği (Y01–Y30); yoksa boş metin"},
	},
	"required":             []string{"niyet", "saat", "kaynak_id", "arac", "yol_id"},
	"additionalProperties": false,
}

// InterpretSystemPrompt is the system prompt of the question-parsing call. It must
// contain "soru çözümleyicisi" (tests and fakes tell the two calls apart by it).
const InterpretSystemPrompt = `Sen Bitlis valiliği kış afet koordinasyon merkezinin soru çözümleyicisisin.
Operatörün Türkçe sorusunu yapılandırılmış bir isteğe çevirirsin. HESAP YAPMAZSIN, cevap yazmazsın.
Niyetler:
- rota: bir yerleşimden en yakın hastaneye rota ("X'ten ambulans çıkarsa hangi hastaneye gider?")
- yol_durumu: tek bir yolun durumu ("Y12 açık mı?", "Hizan–Dereboyu yolu kapalı mı?")
- kapali_yollar: o saatte kapalı/riskli yolların listesi
- ulasilamayan_koyler: hiçbir hastaneye ulaşamayan köyler
- anlasilamadi: soru bunlardan biri değil ya da gerekli bilgi yok
Kurallar:
- kaynak_id ve yol_id YALNIZ verilen listelerdeki kimliklerden biri olabilir; emin değilsen boş metin.
- Yazım hatalı ya da çekim ekli adları ("Taslıyamac'dan") listedeki ada eşle.
- saat 0–23 tam sayı: "akşam 8" = 20, "öğleden sonra 3" = 15, "gece yarısı" = 0; dakika varsa saat başına indir; saat yoksa -1.
- arac: ambulans / 4x4 / arazi aracı / dört çeker → "4x4"; binek / otomobil / taksi / standart → "standart"; belirtilmemişse "".
- Yalnız şemaya uyan JSON döndür.
Örnekler (kimlikler yalnız örnek; gerçek listeye bak):
"Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider?"
  → {"niyet":"rota","saat":10,"kaynak_id":"K06","arac":"4x4","yol_id":""}
"Kayalıdere'den akşam 8'de binek araçla hastaneye nasıl gidilir?"
  → {"niyet":"rota","saat":20,"kaynak_id":"K07","arac":"standart","yol_id":""}
"Y12 saat 5'te açık mı?" → {"niyet":"yol_durumu","saat":5,"kaynak_id":"","arac":"","yol_id":"Y12"}
"Hizan ile Dereboyu arasındaki yol kapalı mı?" → yolu listeden bul (Hizan–Dereboyu): yol_durumu
"Sabah 7'de hangi yollar kapalı?" → {"niyet":"kapali_yollar","saat":7,"kaynak_id":"","arac":"","yol_id":""}
"Gece yarısı standart araçla hangi köyler hastaneye ulaşamaz?"
  → {"niyet":"ulasilamayan_koyler","saat":0,"kaynak_id":"","arac":"standart","yol_id":""}
"Yarın hava nasıl olacak?" → {"niyet":"anlasilamadi","saat":-1,"kaynak_id":"","arac":"","yol_id":""}`

// InterpretPrompt builds the user message of the question-parsing call.
func InterpretPrompt(question string, c InterpretContext) string {
	lines := []string{"Yerleşimler:"}
	for _, s := range c.Settlements {
		kind := "köy"
		if s.Kind == model.KindCenter {
			kind = "ilçe merkezi, hastaneli"
		}
		lines = append(lines, fmt.Sprintf("%s: %s (%s, %s)", s.ID, s.Name, s.District, kind))
	}
	lines = append(lines, "", "Yollar:")
	for _, r := range c.Roads {
		start, end := r.StartName, r.EndName
		if start == "" {
			start = r.Start
		}
		if end == "" {
			end = r.End
		}
		lines = append(lines, fmt.Sprintf("%s: %s–%s", r.ID, start, end))
	}
	hour := "yok"
	if c.DefaultHour != nil {
		hour = fmt.Sprint(*c.DefaultHour)
	}
	lines = append(lines, "",
		fmt.Sprintf("Arayüzde seçili saat: %s (soruda saat yoksa -1 döndür; seçili saati ajan uygular).", hour),
		"", "Soru: "+question)
	return strings.Join(lines, "\n")
}

// Interpret asks the model to parse the question. The raw object is returned as-is:
// the caller MUST validate it against the settlement/road lists (intent.Build).
func (c *Client) Interpret(ctx context.Context, question string, ic InterpretContext) (map[string]any, error) {
	return c.send(ctx, request{
		System: InterpretSystemPrompt, User: InterpretPrompt(question, ic), Schema: interpretSchema, MaxToken: 2048,
	})
}
