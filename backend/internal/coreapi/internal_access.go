package coreapi

import (
	"crypto/sha256"
	"crypto/subtle"
	"net/http"
	"strings"

	"github.com/tetha42/code-night/backend/internal/httpkit"
)

// ServiceKeyHeader carries the shared secret between the services.
const ServiceKeyHeader = "X-Servis-Anahtari"

// isInternalPath: /ic and /ic/* need the service key.
func isInternalPath(p string) bool { return p == "/ic" || strings.HasPrefix(p, "/ic/") }

// keyMatches compares SHA-256 digests in constant time (equal length, and the
// duration does not reveal the key length).
func keyMatches(got, want string) bool {
	if got == "" {
		return false
	}
	a, b := sha256.Sum256([]byte(got)), sha256.Sum256([]byte(want))
	return subtle.ConstantTimeCompare(a[:], b[:]) == 1
}

// checkServiceKey is the guard of /ic/*: it runs BEFORE 404/405 so an unauthenticated
// caller cannot even learn which internal addresses exist.
func (s *Server) checkServiceKey(r *http.Request) error {
	if !keyMatches(r.Header.Get(ServiceKeyHeader), s.cfg.ServiceKey) {
		return httpkit.NewError(http.StatusUnauthorized,
			"Servis anahtarı eksik ya da yanlış (X-Servis-Anahtari başlığı).")
	}
	return nil
}

func guardInternal(s *Server) httpkit.Guard {
	return httpkit.Guard{Match: isInternalPath, Check: s.checkServiceKey}
}

// GET /health → {ok, servis, hava_arizasi}
func (s *Server) health(*httpkit.Ctx) (any, error) {
	return map[string]any{"ok": true, "servis": "cekirdek", "hava_arizasi": s.fault.Load()}, nil
}
