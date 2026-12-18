package service

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/tetha42/code-night/backend/internal/agent/flow"
	"github.com/tetha42/code-night/backend/internal/httpkit"
)

// keyMatches compares keys in constant time (hashed first so length does not leak).
func keyMatches(got, want string) bool {
	if got == "" {
		return false
	}
	a, b := sha256.Sum256([]byte(got)), sha256.Sum256([]byte(want))
	return subtle.ConstantTimeCompare(a[:], b[:]) == 1
}

// readBody reads at most maxBodyBytes; larger bodies → 413.
func readBody(r *http.Request) ([]byte, error) {
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxBodyBytes+1))
	if err != nil {
		return nil, httpkit.NewError(http.StatusBadRequest, "İstek gövdesi okunamadı.")
	}
	if len(raw) > maxBodyBytes {
		return nil, httpkit.NewError(http.StatusRequestEntityTooLarge,
			fmt.Sprintf("İstek gövdesi çok büyük (en fazla %d bayt).", maxBodyBytes))
	}
	return raw, nil
}

var hourPattern = regexp.MustCompile(`^(\d{1,2})(?::00)?$`)

// parseAskBody validates the /sor body: {soru, saat?}. Errors are 400 with a clear Turkish message.
func parseAskBody(raw []byte) (flow.Request, error) {
	var body any
	if err := json.Unmarshal(raw, &body); err != nil {
		return flow.Request{}, httpkit.BadRequest(`Gövde geçerli JSON değil. Örnek: {"soru": "Saat 10:00'da Taşlıyamaç'tan ambulans çıkarsa hangi hastaneye gider?"}`)
	}
	obj, ok := body.(map[string]any)
	if !ok {
		return flow.Request{}, httpkit.BadRequest("Gövde bir JSON nesnesi olmalı.")
	}
	question, isString := obj["soru"].(string)
	if !isString || strings.TrimSpace(question) == "" {
		return flow.Request{}, httpkit.BadRequest(`"soru" alanı zorunlu (boş olmayan metin).`)
	}
	question = strings.TrimSpace(question)
	if utf8.RuneCountInString(question) > maxQuestionLen {
		return flow.Request{}, httpkit.BadRequest(fmt.Sprintf(`"soru" en fazla %d karakter olabilir.`, maxQuestionLen))
	}
	req := flow.Request{Question: question}
	rawHour, present := obj["saat"]
	if !present || rawHour == nil || rawHour == "" {
		return req, nil
	}
	var text string
	switch v := rawHour.(type) {
	case float64:
		text = strconv.FormatFloat(v, 'f', -1, 64)
	case string:
		text = strings.TrimSpace(v)
	default:
		text = fmt.Sprint(v)
	}
	hour := -1
	if m := hourPattern.FindStringSubmatch(text); m != nil {
		hour, _ = strconv.Atoi(m[1])
	}
	if hour < 0 || hour > 23 {
		shown, _ := httpkit.MarshalJSON(rawHour)
		return flow.Request{}, httpkit.BadRequest(fmt.Sprintf("Geçersiz saat: %s. 0–23 arası tam saat olmalı.", shown))
	}
	req.Hour = &hour
	return req, nil
}
