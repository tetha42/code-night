package seedaudit

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
)

// ValidationError is returned by Report.Err when records were rejected
// (legacy VeriHatasi). It carries the whole report.
type ValidationError struct{ Report Report }

func (e *ValidationError) Error() string {
	first := Issue{}
	for _, i := range e.Report.Issues {
		if i.Severity == SeverityError {
			first = i
			break
		}
	}
	return fmt.Sprintf("Veri denetimi: %d hata, %d uyarı; içe aktarılmadı. İlk hata: %s — %s",
		e.Report.ErrorCount, e.Report.WarningCount, first.Record, first.Problem)
}

// Err returns a *ValidationError when the report has errors, else nil.
// A seed importer calls: if err := seedaudit.AuditBytes(...).Err(); err != nil { abort }.
func (r Report) Err() error {
	if r.ErrorCount == 0 {
		return nil
	}
	return &ValidationError{Report: r}
}

// AsValidationError extracts a *ValidationError from err.
func AsValidationError(err error) (*ValidationError, bool) {
	var ve *ValidationError
	ok := errors.As(err, &ve)
	return ve, ok
}

// Text renders the report as readable text (CLI and logs), identical to the
// legacy raporMetni.
func (r Report) Text() string {
	lines := []string{fmt.Sprintf("Veri denetimi: %d hata, %d uyarı", r.ErrorCount, r.WarningCount)}
	for _, i := range r.Issues {
		label := "uyarı"
		if i.Severity == SeverityError {
			label = "HATA "
		}
		lines = append(lines, fmt.Sprintf("  %s  %s %s %s %s", label,
			padEnd(i.Record, 6), padEnd(i.File, 12), padEnd(i.Kind, 9), i.Problem))
	}
	lines = append(lines, fmt.Sprintf("İçe alınabilir: %d yerleşim, %d yol", len(r.Settlements), len(r.Roads)))
	return strings.Join(lines, "\n")
}

// IssuesJSON renders only the issue list, indented like JSON.stringify(x, null, 2).
func (r Report) IssuesJSON() string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	_ = enc.Encode(r.Issues)
	return strings.TrimSuffix(buf.String(), "\n")
}

var utf8BOM = []byte{0xEF, 0xBB, 0xBF}

// decode parses JSON bytes (BOM tolerated); ok=false means unreadable.
func decode(data []byte) (value any, err error) {
	data = bytes.TrimPrefix(data, utf8BOM)
	err = json.Unmarshal(data, &value)
	return value, err
}

// AuditBytes decodes both JSON documents and audits them. Broken JSON is a
// report line, not a failure. Settlements default to an empty set and roads to
// an empty list when their document is unreadable (legacy behaviour).
func AuditBytes(settlementsJSON, roadsJSON []byte) Report {
	var readIssues []Issue
	read := func(data []byte, name string, fallback any) any {
		v, err := decode(data)
		if err != nil {
			readIssues = append(readIssues, Issue{name, "(dosya)", SeverityError, KindInvalid, "okunamadı: " + err.Error()})
			return fallback
		}
		return v
	}
	s := read(settlementsJSON, "yerlesimler", map[string]any{"merkezler": []any{}, "koyler": []any{}})
	r := read(roadsJSON, "yollar", []any{})
	report := Audit(s, r)
	report.Issues = append(readIssues, report.Issues...)
	report.ErrorCount += len(readIssues)
	return report
}

// AuditFiles reads the two files and audits them. An unreadable file or broken
// JSON becomes an "okunamadı" issue instead of an error.
func AuditFiles(settlementsPath, roadsPath string) Report {
	var readIssues []Issue
	load := func(path, name string) []byte {
		data, err := os.ReadFile(path)
		if err != nil {
			readIssues = append(readIssues, Issue{name, "(dosya)", SeverityError, KindInvalid, "okunamadı: " + err.Error()})
			return nil
		}
		return data
	}
	s, r := load(settlementsPath, "yerlesimler"), load(roadsPath, "yollar")
	report := AuditBytes(orDefault(s, `{"merkezler":[],"koyler":[]}`, len(readIssues) > 0 && s == nil), orDefault(r, `[]`, r == nil))
	report.Issues = append(readIssues, report.Issues...)
	report.ErrorCount += len(readIssues)
	return report
}

func orDefault(data []byte, fallback string, useFallback bool) []byte {
	if useFallback {
		return []byte(fallback)
	}
	return data
}
