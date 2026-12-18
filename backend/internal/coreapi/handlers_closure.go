package coreapi

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/tetha42/code-night/backend/internal/closure"
	"github.com/tetha42/code-night/backend/internal/httpkit"
	"github.com/tetha42/code-night/backend/internal/model"
	"github.com/tetha42/code-night/backend/internal/routing"
	"github.com/tetha42/code-night/backend/internal/store"
)

// archiveTimeout bounds the best-effort archive upload.
const archiveTimeout = 5 * time.Second

func closureError(err error) error {
	var inv *closure.InvalidError
	if errors.As(err, &inv) {
		return httpkit.BadRequest(inv.Message, inv.Details)
	}
	return err
}

// archiveClosureBody stores the raw request body at archive/closures/<RFC3339>.json.
// Best effort: failures are logged and never affect the answer.
func (s *Server) archiveClosureBody(ctx context.Context, raw string) {
	if s.objects == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), archiveTimeout)
	defer cancel()
	key := "archive/closures/" + time.Now().UTC().Format("2006-01-02T15:04:05.000Z") + ".json"
	if _, err := s.objects.Put(ctx, key, strings.NewReader(raw), int64(len(raw)), "application/json"); err != nil {
		s.log.Warn("closure archive failed", "key", key, "error", err)
	}
}

type isolatedSummary struct {
	Villages   []villageNamed `json:"koyler"`
	Population int            `json:"toplam_nufus"`
	Count      int            `json:"koy_sayisi"`
}

type villageNamed struct {
	ID         string `json:"id"`
	Name       string `json:"ad"`
	District   string `json:"ilce"`
	Population int    `json:"nufus"`
}

type isolationGroup struct {
	Villages      []string `json:"koyler"`
	Population    int      `json:"nufus"`
	BoundaryRoads []string `json:"sinir_yollari"`
}

type isolationAnalysis struct {
	Basis         string           `json:"esas"`
	Rule          string           `json:"kural"`
	Written       bool             `json:"yazildi"`
	Close         []string         `json:"kapat"`
	Open          []string         `json:"ac"`
	Count         int              `json:"koy_sayisi"`
	Population    int              `json:"toplam_nufus"`
	Villages      []villageNamed   `json:"koyler"`
	IsolatedNow   []string         `json:"simdiden_izole"`
	NewlyIsolated []string         `json:"yeni_izole"`
	Rescued       []string         `json:"kurtulan"`
	Groups        []isolationGroup `json:"gruplar"`
}

func toSet(ids []string) map[string]bool {
	m := make(map[string]bool, len(ids))
	for _, id := range ids {
		m[id] = true
	}
	return m
}

func difference(a, b []string) []string {
	in := toSet(b)
	out := []string{}
	for _, x := range a {
		if !in[x] {
			out = append(out, x)
		}
	}
	return out
}

// analyzeIsolation is legacy izoleAnaliz: stored statuses only, no weather; nothing is written.
func (s *Server) analyzeIsolation(ctx context.Context, closeIDs, openIDs []string) (isolationAnalysis, error) {
	settlements, err := s.repo.ListSettlements(ctx, store.SettlementFilter{})
	if err != nil {
		return isolationAnalysis{}, err
	}
	roads, err := s.repo.ListRoads(ctx, store.RoadFilter{})
	if err != nil {
		return isolationAnalysis{}, err
	}
	if closeIDs == nil {
		closeIDs = []string{}
	}
	if openIDs == nil {
		openIDs = []string{}
	}
	edges := routing.EdgesFromRoads(roads)
	opts := routing.IsolationOptions{Close: toSet(closeIDs), Open: toSet(openIDs)}
	now := routing.IsolatedVillageIDs(settlements, edges, routing.IsolationOptions{})
	after := routing.IsolatedVillageIDs(settlements, edges, opts)
	byID := make(map[string]model.Settlement, len(settlements))
	for _, st := range settlements {
		byID[st.ID] = st
	}
	a := isolationAnalysis{
		Basis: "kayitli_durum", Close: closeIDs, Open: openIDs,
		Rule:          "Hava verisi kullanılmaz: acik ve riskli yollar geçilebilir, kapali yollar geçilemez.",
		Villages:      []villageNamed{},
		IsolatedNow:   now,
		NewlyIsolated: difference(after, now),
		Rescued:       difference(now, after),
		Groups:        []isolationGroup{},
	}
	for _, id := range after {
		st := byID[id]
		v := villageNamed{ID: id, Name: st.Name, District: st.District, Population: popOf(st.Population)}
		a.Villages = append(a.Villages, v)
		a.Population += v.Population
	}
	a.Count = len(a.Villages)
	passable := []routing.Edge{}
	for _, e := range edges {
		if routing.IsPassable(e, opts) {
			passable = append(passable, e)
		}
	}
	adj := routing.BuildStoredAdjacency(settlements, passable)
	remaining := toSet(after)
	for _, village := range after {
		if !remaining[village] {
			continue
		}
		group := []string{}
		for id := range routing.ReachableFrom(adj, []string{village}) {
			group = append(group, id)
		}
		sort.Strings(group)
		inside := toSet(group)
		g := isolationGroup{Villages: group, BoundaryRoads: []string{}}
		for _, id := range group {
			delete(remaining, id)
			g.Population += popOf(byID[id].Population)
		}
		for _, e := range edges {
			if inside[e.Start] != inside[e.End] {
				g.BoundaryRoads = append(g.BoundaryRoads, e.ID)
			}
		}
		sort.Strings(g.BoundaryRoads)
		a.Groups = append(a.Groups, g)
	}
	return a, nil
}

// GET /api/analiz/izole-koyler?kapat=Y14,Y15&ac=Y12 — simulation, nothing is written.
func (s *Server) isolatedVillagesAnalysis(c *httpkit.Ctx) (any, error) {
	upper := func(ids []string) []string {
		out := make([]string, len(ids))
		for i, id := range ids {
			out[i] = strings.ToUpper(id)
		}
		return out
	}
	closeIDs := upper(httpkit.ListQuery(c.Query, "kapat"))
	openIDs := upper(httpkit.ListQuery(c.Query, "ac"))
	all := []string{}
	seen := map[string]bool{}
	for _, id := range append(append([]string{}, closeIDs...), openIDs...) {
		if !seen[id] {
			seen[id] = true
			all = append(all, id)
		}
	}
	unknown, err := s.repo.UnknownRoadIDs(c.R.Context(), all)
	if err != nil {
		return nil, err
	}
	if len(unknown) > 0 {
		return nil, httpkit.BadRequest("Bilinmeyen yol id: " + strings.Join(unknown, ", ") + ".")
	}
	var both []string
	inOpen := toSet(openIDs)
	for _, id := range closeIDs {
		if inOpen[id] {
			both = append(both, id)
		}
	}
	if len(both) > 0 {
		return nil, httpkit.BadRequest("Aynı yol hem \"kapat\" hem \"ac\" içinde olamaz: " + strings.Join(both, ", ") + ".")
	}
	return s.analyzeIsolation(c.R.Context(), closeIDs, openIDs)
}

type closureResult struct {
	Source      *string            `json:"kaynak"`
	PublishedAt *string            `json:"yayin_zamani"`
	Who         string             `json:"kim"`
	Reason      string             `json:"gerekce"`
	When        string             `json:"ne_zaman"`
	Closed      []string           `json:"kapatilan"`
	AlreadyShut []string           `json:"zaten_kapali"`
	Records     int                `json:"gecmis_kayitlari"`
	Changes     []store.BulkChange `json:"degisenler"`
	Isolated    isolatedSummary    `json:"izole"`
}

// POST /api/kapatma/ice-aktar — all or nothing; the raw body is archived afterwards.
func (s *Server) importClosures(c *httpkit.Ctx) (any, error) {
	ctx := c.R.Context()
	raw, err := httpkit.ReadBody(c.R)
	if err != nil {
		return nil, err
	}
	data, err := httpkit.ParseJSONAny(raw)
	if err != nil {
		return nil, err
	}
	list, err := closure.Parse(data)
	if err != nil {
		return nil, closureError(err)
	}
	who, reason, err := closure.ExtraFields(data)
	if err != nil {
		return nil, closureError(err)
	}
	change := model.StatusChange{Status: model.StatusClosed, Who: list.ResolveWho(who), Reason: list.ResolveReason(reason)}
	res, err := s.repo.ApplyClosures(ctx, list.IDs, change)
	var unknown *store.UnknownRoadsError
	if errors.As(err, &unknown) {
		return nil, httpkit.BadRequest("Bilinmeyen yol id: "+strings.Join(unknown.IDs, ", ")+". Hiçbir yol değiştirilmedi.",
			map[string]any{"bilinmeyen_yollar": unknown.IDs})
	} else if err != nil {
		return nil, err
	}
	normalizeBulk(&res)
	analysis, err := s.analyzeIsolation(ctx, nil, nil)
	if err != nil {
		return nil, err
	}
	out := closureResult{
		Source: list.Source, PublishedAt: list.PublishedAt, Who: change.Who, Reason: change.Reason, When: res.When,
		Closed: []string{}, AlreadyShut: []string{}, Records: res.ChangedCount, Changes: res.Changed,
		Isolated: isolatedSummary{Villages: analysis.Villages, Population: analysis.Population, Count: analysis.Count},
	}
	for _, ch := range res.Changed {
		out.Closed = append(out.Closed, ch.RoadID)
	}
	for _, sk := range res.Skipped {
		out.AlreadyShut = append(out.AlreadyShut, sk.RoadID)
	}
	s.archiveClosureBody(ctx, raw)
	return out, nil
}
