package httpkit

import (
	"log/slog"
	"net/http"
	"runtime/debug"
	"time"
)

// StatusRecorder remembers the status code and byte count of an answer.
type StatusRecorder struct {
	http.ResponseWriter
	Status  int
	Written int
	wrote   bool
}

// WriteHeader records the status.
func (s *StatusRecorder) WriteHeader(code int) {
	if !s.wrote {
		s.Status, s.wrote = code, true
	}
	s.ResponseWriter.WriteHeader(code)
}

// Write records the byte count (implicit 200).
func (s *StatusRecorder) Write(b []byte) (int, error) {
	if !s.wrote {
		s.Status, s.wrote = http.StatusOK, true
	}
	n, err := s.ResponseWriter.Write(b)
	s.Written += n
	return n, err
}

// Unwrap lets http.ResponseController reach the real writer.
func (s *StatusRecorder) Unwrap() http.ResponseWriter { return s.ResponseWriter }

// Wrote reports whether headers were already sent.
func (s *StatusRecorder) Wrote() bool { return s.wrote }

// Recover turns a panic into the generic JSON 500 answer (if nothing was sent yet).
func Recover(log *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec, ok := w.(*StatusRecorder)
		if !ok {
			rec = &StatusRecorder{ResponseWriter: w}
			w = rec
		}
		defer func() {
			if p := recover(); p != nil {
				if p == http.ErrAbortHandler { //nolint:errorlint // sentinel panic value
					panic(p)
				}
				log.Error("panic in handler", "method", r.Method, "path", r.URL.Path,
					"panic", p, "stack", string(debug.Stack()))
				if !rec.Wrote() {
					WriteError(w, r, NewError(http.StatusInternalServerError, InternalErrorMessage))
				}
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// AccessLog logs one structured line per request. Paths for which quiet returns
// true (health probes) are logged at debug level.
func AccessLog(log *slog.Logger, quiet func(path string) bool, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &StatusRecorder{ResponseWriter: w}
		next.ServeHTTP(rec, r)
		level := slog.LevelInfo
		if quiet != nil && quiet(r.URL.Path) {
			level = slog.LevelDebug
		}
		status := rec.Status
		if status == 0 {
			status = http.StatusOK
		}
		log.Log(r.Context(), level, "request", "method", r.Method, "path", r.URL.Path,
			"status", status, "bytes", rec.Written, "ms", time.Since(start).Milliseconds())
	})
}

// Preflight answers CORS OPTIONS requests with 204 and the CORS headers.
func Preflight(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			SetCORS(w.Header())
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
