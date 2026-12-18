package coreapi

import (
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/tetha42/code-night/backend/internal/httpkit"
	"github.com/tetha42/code-night/backend/internal/objectstore"
)

const maxAssetBytes = 64 * 1024 * 1024

type assetInfo struct {
	Key          string `json:"anahtar"`
	Size         int64  `json:"boyut"`
	ContentType  string `json:"tur"`
	ETag         string `json:"etag"`
	LastModified string `json:"son_degisiklik"`
}

func toAssetInfo(o objectstore.ObjectInfo) assetInfo {
	a := assetInfo{Key: o.Key, Size: o.Size, ContentType: o.ContentType, ETag: quoteETag(o.ETag)}
	if !o.LastModified.IsZero() {
		a.LastModified = o.LastModified.UTC().Format(time.RFC3339)
	}
	return a
}

func quoteETag(e string) string {
	if e == "" || strings.HasPrefix(e, `"`) || strings.HasPrefix(e, "W/") {
		return e
	}
	return `"` + e + `"`
}

func assetError(err error, key string) error {
	switch {
	case errors.Is(err, objectstore.ErrNotFound):
		return httpkit.NotFound("Varlık bulunamadı: " + key)
	case errors.Is(err, objectstore.ErrInvalidKey):
		return httpkit.BadRequest("Geçersiz varlık anahtarı.")
	}
	return err
}

// GET /api/varliklar[?onek=seed/] → {"sayi":n,"varliklar":[{anahtar,boyut,tur,etag,son_degisiklik}]}
func (s *Server) assetList(c *httpkit.Ctx) (any, error) {
	if s.objects == nil {
		return nil, httpkit.NewError(http.StatusServiceUnavailable, "Nesne depolama yapılandırılmamış.")
	}
	objs, err := s.objects.List(c.R.Context(), httpkit.QueryValue(c.Query, "onek"))
	if err != nil {
		return nil, assetError(err, "")
	}
	list := make([]assetInfo, 0, len(objs))
	for _, o := range objs {
		list = append(list, toAssetInfo(o))
	}
	return map[string]any{"sayi": len(list), "varliklar": list}, nil
}

// GET /api/varliklar/{key...} → the object, with ETag + Cache-Control; 304 on If-None-Match.
func (s *Server) assetGet(c *httpkit.Ctx) (any, error) {
	if s.objects == nil {
		return nil, httpkit.NewError(http.StatusServiceUnavailable, "Nesne depolama yapılandırılmamış.")
	}
	key := c.Params["key"]
	rc, info, err := s.objects.Get(c.R.Context(), key)
	if err != nil {
		return nil, assetError(err, key)
	}
	defer rc.Close()
	etag := quoteETag(info.ETag)
	headers := map[string]string{
		"Cache-Control": "public, no-cache", // always revalidate with the ETag; IndexedDB keeps the copy
		"Content-Type":  orDefault(info.ContentType, "application/octet-stream"),
	}
	if etag != "" {
		headers["ETag"] = etag
	}
	if !info.LastModified.IsZero() {
		headers["Last-Modified"] = info.LastModified.UTC().Format(http.TimeFormat)
	}
	if etag != "" && etagMatches(c.R.Header.Get("If-None-Match"), etag) {
		return &httpkit.RawResponse{Status: http.StatusNotModified, Headers: headers}, nil
	}
	data, err := io.ReadAll(io.LimitReader(rc, maxAssetBytes))
	if err != nil {
		return nil, assetError(err, key)
	}
	return &httpkit.RawResponse{Status: http.StatusOK, Headers: headers, Body: data}, nil
}

// etagMatches implements the weak comparison of If-None-Match.
func etagMatches(header, etag string) bool {
	norm := func(v string) string { return strings.TrimPrefix(strings.TrimSpace(v), "W/") }
	for _, part := range strings.Split(header, ",") {
		p := strings.TrimSpace(part)
		if p == "*" || (p != "" && norm(p) == norm(etag)) {
			return true
		}
	}
	return false
}
