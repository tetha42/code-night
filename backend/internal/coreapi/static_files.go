package coreapi

import (
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/tetha42/code-night/backend/internal/httpkit"
)

// mimeTypes is the legacy MIME map plus PWA types.
var mimeTypes = map[string]string{
	".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json; charset=utf-8",
	".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
	".gif": "image/gif", ".ico": "image/x-icon", ".webp": "image/webp",
	".woff": "font/woff", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
	".map": "application/json; charset=utf-8", ".wasm": "application/wasm",
}

func contentTypeOf(file string) string {
	ext := strings.ToLower(filepath.Ext(file))
	if t, ok := mimeTypes[ext]; ok {
		return t
	}
	if t := mime.TypeByExtension(ext); t != "" {
		return t
	}
	return "application/octet-stream"
}

// serveStatic serves WEB_ROOT: GET/HEAD only, "/" or a directory → index.html,
// no path traversal (also through symlinks), Cache-Control: no-cache everywhere so
// a new release is picked up at once; the service worker script is never cached and
// may control the whole origin.
func (s *Server) serveStatic(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		httpkit.WriteText(w, http.StatusMethodNotAllowed, "Yöntem desteklenmiyor")
		return
	}
	if s.root == "" {
		httpkit.WriteText(w, http.StatusNotFound, "Dosya bulunamadı")
		return
	}
	requested := r.URL.Path
	if strings.ContainsRune(requested, 0) {
		httpkit.WriteText(w, http.StatusBadRequest, "Bozuk URL")
		return
	}
	// path.Clean on a rooted path removes every ".." that could climb out of the root.
	file := filepath.Join(s.root, filepath.FromSlash(path.Clean("/"+requested)))
	if info, err := os.Stat(file); err == nil && info.IsDir() {
		file = filepath.Join(file, "index.html")
	}
	if !s.insideRoot(file) {
		httpkit.WriteText(w, http.StatusForbidden, "Erişim reddedildi")
		return
	}
	f, err := os.Open(file)
	if err != nil {
		httpkit.WriteText(w, http.StatusNotFound, "Dosya bulunamadı")
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.IsDir() {
		httpkit.WriteText(w, http.StatusNotFound, "Dosya bulunamadı")
		return
	}
	h := w.Header()
	h.Set("Content-Type", contentTypeOf(file))
	h.Set("Cache-Control", "no-cache")
	if filepath.Base(file) == "sw.js" {
		h.Set("Service-Worker-Allowed", "/")
	}
	http.ServeContent(w, r, filepath.Base(file), info.ModTime(), f)
}

// insideRoot resolves symlinks and checks the real path is still under the real root.
func (s *Server) insideRoot(file string) bool {
	real, err := filepath.EvalSymlinks(file)
	if err != nil {
		return true // missing file: the caller answers 404
	}
	return real == s.realRoot || strings.HasPrefix(real, s.realRoot+string(filepath.Separator))
}
