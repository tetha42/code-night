package coreapi

import (
	"errors"
	"fmt"
	"strings"

	"github.com/tetha42/code-night/backend/internal/httpkit"
	"github.com/tetha42/code-night/backend/internal/model"
	"github.com/tetha42/code-night/backend/internal/risk"
	"github.com/tetha42/code-night/backend/internal/store"
)

// Settlement sort options and directions (legacy SIRALAMALAR / YONLER).
var (
	settlementSortOptions = []string{store.SortByAltitude, store.SortByPopulation, store.SortByName}
	sortDirections        = []string{store.OrderAsc, store.OrderDesc}
	settlementKinds       = []string{model.KindCenter, model.KindVillage}
)

// handle registers a route; unexpected (non-HTTP) errors are logged before the generic 500.
func (s *Server) handle(method, pattern string, h httpkit.Handler) {
	s.router.Handle(method, pattern, func(c *httpkit.Ctx) (any, error) {
		v, err := h(c)
		if err != nil && httpkit.AsError(err) == nil && !errors.Is(err, httpkit.ErrHandled) {
			s.log.Error("handler failed", "method", c.R.Method, "path", c.R.URL.Path, "error", err)
		}
		return v, err
	})
}

func roadNotFound(id string) error       { return httpkit.NotFound("Yol bulunamadı: " + id) }
func settlementNotFound(id string) error { return httpkit.NotFound("Yerleşim bulunamadı: " + id) }

// GET /api/health
func (s *Server) apiHealth(*httpkit.Ctx) (any, error) { return map[string]bool{"ok": true}, nil }

// GET /api/meta
func (s *Server) meta(c *httpkit.Ctx) (any, error) { return s.repo.Meta(c.R.Context()) }

// GET /api/graf
func (s *Server) graph(c *httpkit.Ctx) (any, error) { return s.repo.Graph(c.R.Context()) }

// settlementFilter validates ?ilce=&tur=&sirala=&yon= (legacy yerlesimlerListe).
func (s *Server) settlementFilter(c *httpkit.Ctx) (store.SettlementFilter, error) {
	var f store.SettlementFilter
	var err error
	if f.Kind, err = httpkit.MustBeOneOf(httpkit.QueryValue(c.Query, "tur"), settlementKinds, "tur"); err != nil {
		return f, err
	}
	if f.SortBy, err = httpkit.MustBeOneOf(httpkit.QueryValue(c.Query, "sirala"), settlementSortOptions, "sirala"); err != nil {
		return f, err
	}
	if f.Order, err = httpkit.MustBeOneOf(httpkit.QueryValue(c.Query, "yon"), sortDirections, "yon"); err != nil {
		return f, err
	}
	if f.Order == "" {
		f.Order = store.OrderAsc
	}
	f.District = httpkit.QueryValue(c.Query, "ilce")
	if f.District != "" {
		meta, err := s.repo.Meta(c.R.Context())
		if err != nil {
			return f, err
		}
		if matched, ok := risk.MatchDistrict(f.District, meta.Districts); ok { // "guroymak" → "Güroymak"
			f.District = matched
		}
	}
	return f, nil
}

// GET /api/yerlesimler?ilce=&tur=&sirala=&yon=
func (s *Server) listSettlements(c *httpkit.Ctx) (any, error) {
	f, err := s.settlementFilter(c)
	if err != nil {
		return nil, err
	}
	return s.repo.ListSettlements(c.R.Context(), f)
}

// GET /api/yerlesimler/{id}
func (s *Server) settlementDetail(c *httpkit.Ctx) (any, error) {
	d, err := s.repo.SettlementDetail(c.R.Context(), c.Params["id"])
	if errors.Is(err, store.ErrNotFound) {
		return nil, settlementNotFound(c.Params["id"])
	}
	return d, err
}

// roadFilter validates ?durum=&tip=&hava_bolgesi= (legacy yollarListe).
func (s *Server) roadFilter(c *httpkit.Ctx) (store.RoadFilter, error) {
	var f store.RoadFilter
	var err error
	if f.Status, err = httpkit.MustBeOneOf(httpkit.QueryValue(c.Query, "durum"), model.Statuses, "durum"); err != nil {
		return f, err
	}
	if f.Type, err = httpkit.MustBeOneOf(httpkit.QueryValue(c.Query, "tip"), model.RoadTypes, "tip"); err != nil {
		return f, err
	}
	f.WeatherRegion = httpkit.QueryValue(c.Query, "hava_bolgesi")
	if f.WeatherRegion != "" {
		meta, err := s.repo.Meta(c.R.Context())
		if err != nil {
			return f, err
		}
		if matched, ok := risk.MatchDistrict(f.WeatherRegion, meta.WeatherRegions); ok {
			f.WeatherRegion = matched
		}
	}
	return f, nil
}

// GET /api/yollar?durum=&tip=&hava_bolgesi=
func (s *Server) listRoads(c *httpkit.Ctx) (any, error) {
	f, err := s.roadFilter(c)
	if err != nil {
		return nil, err
	}
	return s.repo.ListRoads(c.R.Context(), f)
}

// GET /api/yollar/{id}
func (s *Server) roadDetail(c *httpkit.Ctx) (any, error) {
	road, err := s.repo.GetRoad(c.R.Context(), c.Params["id"])
	if errors.Is(err, store.ErrNotFound) {
		return nil, roadNotFound(c.Params["id"])
	}
	return road, err
}

// invalidStatusError is the 400 for a missing/unknown "durum" body field.
func invalidStatusError(value any) error {
	shown := "null"
	if value != nil {
		if b, err := httpkit.MarshalJSON(value); err == nil {
			shown = string(b)
		}
	}
	return httpkit.BadRequest(fmt.Sprintf("Geçersiz durum değeri: %s. Geçerli değerler: %s.",
		shown, strings.Join(model.Statuses, ", ")))
}

// statusChangeFromBody validates "durum", "kim", "gerekce" (shared by single and bulk update).
func statusChangeFromBody(body httpkit.JSONObject) (model.StatusChange, error) {
	status, ok := body["durum"].(string)
	if !ok || !model.ValidStatus(status) {
		return model.StatusChange{}, invalidStatusError(body["durum"])
	}
	who, err := httpkit.RequiredText(body, "kim", 100)
	if err != nil {
		return model.StatusChange{}, err
	}
	reason, err := httpkit.RequiredText(body, "gerekce", 500)
	if err != nil {
		return model.StatusChange{}, err
	}
	return model.StatusChange{Status: status, Who: who, Reason: reason}, nil
}

// PATCH|PUT /api/yollar/{id}[/durum]
// Order: 1) road exists (404)  2) body is a JSON object (400)  3) fields valid (400).
func (s *Server) changeRoadStatus(c *httpkit.Ctx) (any, error) {
	ctx := c.R.Context()
	text, err := httpkit.ReadBody(c.R)
	if err != nil {
		return nil, err
	}
	current, err := s.repo.GetRoad(ctx, c.Params["id"])
	if errors.Is(err, store.ErrNotFound) {
		return nil, roadNotFound(c.Params["id"])
	} else if err != nil {
		return nil, err
	}
	body, err := httpkit.ParseJSONObject(text)
	if err != nil {
		return nil, err
	}
	change, err := statusChangeFromBody(body)
	if err != nil {
		return nil, err
	}
	if change.Status == current.Status {
		return nil, httpkit.BadRequest(fmt.Sprintf("Yol %s zaten \"%s\" durumunda; değişiklik yok.", current.ID, current.Status))
	}
	result, err := s.repo.UpdateRoadStatus(ctx, current.ID, change)
	if errors.Is(err, store.ErrNotFound) {
		return nil, roadNotFound(c.Params["id"])
	}
	return result, err
}

// GET /api/yollar/{id}/gecmis
func (s *Server) roadHistory(c *httpkit.Ctx) (any, error) {
	ctx := c.R.Context()
	if _, err := s.repo.GetRoad(ctx, c.Params["id"]); errors.Is(err, store.ErrNotFound) {
		return nil, roadNotFound(c.Params["id"])
	} else if err != nil {
		return nil, err
	}
	return s.repo.RoadHistory(ctx, c.Params["id"])
}

// historyFilter reads ?kim=&yol=&limit= (unknown road → 404, bad limit → 400).
func (s *Server) historyFilter(c *httpkit.Ctx) (store.HistoryFilter, error) {
	f := store.HistoryFilter{
		Who:    httpkit.QueryValue(c.Query, "kim"),
		RoadID: httpkit.QueryValue(c.Query, "yol"),
	}
	if f.RoadID != "" {
		if _, err := s.repo.GetRoad(c.R.Context(), f.RoadID); errors.Is(err, store.ErrNotFound) {
			return f, roadNotFound(f.RoadID)
		} else if err != nil {
			return f, err
		}
	}
	limit, ok, err := httpkit.IntQuery(c.Query, "limit", 1, 10000)
	if err != nil {
		return f, err
	}
	if ok {
		f.Limit = limit
	}
	return f, nil
}

// GET /api/gecmis?kim=&yol=&limit=
func (s *Server) listHistory(c *httpkit.Ctx) (any, error) {
	f, err := s.historyFilter(c)
	if err != nil {
		return nil, err
	}
	return s.repo.ListHistory(c.R.Context(), f)
}
