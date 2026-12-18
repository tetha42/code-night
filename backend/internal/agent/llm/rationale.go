package llm

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

// Draft is the template answer shown to the model (accurate but mechanical).
type Draft struct {
	Answer string   `json:"cevap"`
	Lines  []string `json:"gerekce"`
}

// Text is the model's written answer.
type Text struct {
	Answer string
	Lines  []string
}

// RationaleInput is everything the model may use. Engine is the raw core answer
// (route, or {koyler, risk}, or risk), already reduced by EngineSummary.
type RationaleInput struct {
	Question string
	Intent   string
	RoadIDs  []string
	Engine   any // result of EngineSummary
	Template Draft
}

var rationaleSchema = map[string]any{
	"type": "object",
	"properties": map[string]any{
		"cevap":   map[string]any{"type": "string", "description": "Operatöre tek cümlelik net cevap"},
		"gerekce": map[string]any{"type": "array", "items": map[string]any{"type": "string"}, "description": "Her yol/neden için bir kısa satır"},
	},
	"required":             []string{"cevap", "gerekce"},
	"additionalProperties": false,
}

// RationaleSystemPrompt is the system prompt of the prose-writing call.
const RationaleSystemPrompt = `Sen Bitlis kış afet koordinasyon merkezinin karar destek asistanısın.
Sana risk ve rota MOTORUNUN hesapladığı ham veri ve şablonla yazılmış bir taslak verilir.
Görevin: operatör için kısa, net, Türkçe bir cevap ve gerekçe satırları yazmak.
KESİN KURALLAR:
- YALNIZ verilen veriyi kullan. Yeni sayı ÜRETME: toplama, çıkarma, yüzde, tahmin, yuvarlama YOK.
  Metne yazdığın her sayı ve her yol/köy kimliği (Y.., K..) veride aynen geçmeli.
- Ondalıkları Türkçe yaz (16,5). Durumları değiştirme; motor "kapalı" dediyse kapalıdır.
- "cevap" ilk cümlesi şu kalıpta olsun (rota sorularında): "<hastane>, <maliyet> birim maliyetle ulaşılır."
- Gerekçede her satır bir yol ya da bir neden: hangi yol neden kapalı/riskli (skoru oluşturan
  etkenlerle), elle kapatılan yolu "elle kapatıldı" diye belirt, ideal rotadan neden sapıldığını söyle.
- En fazla 8 gerekçe satırı. Hava verisi ve varsayım satırlarını ajan ayrıca ekler, sen yazma.
- Yalnız şemaya uyan JSON döndür.`

// marshalPlain is json.Marshal without HTML escaping (like JSON.stringify).
func marshalPlain(v any) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(v)
	return strings.TrimSuffix(buf.String(), "\n")
}

// Rationale asks the model to write the answer from the engine data.
func (c *Client) Rationale(ctx context.Context, in RationaleInput) (Text, error) {
	intent := in.Intent
	if len(in.RoadIDs) > 0 {
		intent += fmt.Sprintf(" (yollar: %s)", strings.Join(in.RoadIDs, ", "))
	}
	user := strings.Join([]string{
		"Soru: " + in.Question,
		"Niyet: " + intent,
		"", "Motor verisi (JSON):", marshalPlain(in.Engine), "",
		"Şablon taslak (doğru ama mekanik; daha anlaşılır yaz, sayıları değiştirme):",
		marshalPlain(in.Template),
	}, "\n")
	obj, err := c.send(ctx, request{System: RationaleSystemPrompt, User: user, Schema: rationaleSchema, MaxToken: 4096})
	if err != nil {
		return Text{}, err
	}
	answer, ok := obj["cevap"].(string)
	rawLines, ok2 := obj["gerekce"].([]any)
	if !ok || strings.TrimSpace(answer) == "" || !ok2 {
		return Text{}, fail(KindBadJSON, "Yapay zeka gerekçesi beklenen biçimde değil.")
	}
	lines := make([]string, 0, len(rawLines))
	for _, l := range rawLines {
		s, isStr := l.(string)
		if !isStr {
			return Text{}, fail(KindBadJSON, "Yapay zeka gerekçesi beklenen biçimde değil.")
		}
		if s = strings.TrimSpace(s); s != "" {
			lines = append(lines, s)
		}
	}
	if len(lines) > 12 {
		lines = lines[:12]
	}
	return Text{Answer: strings.TrimSpace(answer), Lines: lines}, nil
}
