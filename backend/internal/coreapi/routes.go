package coreapi

import "net/http"

// registerRoutes is the whole route table of the core service.
func (s *Server) registerRoutes() {
	s.router.AddGuard(guardInternal(s))
	g, p, pa, pu := http.MethodGet, http.MethodPost, http.MethodPatch, http.MethodPut

	s.handle(g, "/api/health", s.apiHealth)
	s.handle(g, "/health", s.health)
	s.handle(g, "/api/meta", s.meta)
	s.handle(g, "/api/graf", s.graph)
	s.handle(g, "/api/yerlesimler", s.listSettlements)
	s.handle(g, "/api/yerlesimler/{id}", s.settlementDetail)
	s.handle(g, "/api/yollar", s.listRoads)
	s.handle(g, "/api/yollar/{id}", s.roadDetail)
	for _, m := range []string{pa, pu} {
		s.handle(m, "/api/yollar/{id}", s.changeRoadStatus)
		s.handle(m, "/api/yollar/{id}/durum", s.changeRoadStatus)
	}
	s.handle(g, "/api/yollar/{id}/gecmis", s.roadHistory)
	s.handle(g, "/api/gecmis", s.listHistory)

	s.handle(g, "/api/hava", s.weatherList)
	s.handle(g, "/hava", s.weatherList)
	s.handle(g, "/api/risk", s.riskList)
	s.handle(g, "/api/risk/kurallar", s.riskRules)
	s.handle(g, "/api/yollar/{id}/risk", s.roadRisk)
	s.handle(g, "/api/rota", s.route)
	s.handle(g, "/api/rota/koyler", s.villageRoutes)
	s.handle(g, "/api/analiz/izole-koyler", s.isolatedVillagesAnalysis)
	s.handle(p, "/api/kapatma/ice-aktar", s.importClosures)

	s.handle(g, "/api/istatistik", s.statistics)
	s.handle(p, "/api/yollar/toplu-durum", s.bulkStatus)
	s.handle(g, "/api/yollar.csv", s.roadsCSV)
	s.handle(g, "/api/yerlesimler.csv", s.settlementsCSV)
	s.handle(g, "/api/gecmis.csv", s.historyCSV)

	// internal endpoints (service key required, checked before 404/405)
	s.handle(g, "/ic/yerlesimler", s.icSettlements)
	s.handle(g, "/ic/yollar", s.icRoads)
	s.handle(g, "/ic/hava", s.icWeather)
	s.handle(g, "/ic/ariza", s.faultState)
	s.handle(p, "/ic/ariza", s.setFault)
	s.handle(p, "/ic/rota", s.icRoute)
	s.handle(p, "/ic/risk", s.icRisk)
	s.handle(p, "/ic/koyler", s.icVillages)

	// browser-facing agent proxy (the key is added here, the browser never sees it)
	s.handle(p, "/api/ajan/sor", s.agentAsk)
	s.handle(g, "/api/ajan/durum", s.agentStatus)
	s.handle(g, "/api/ajan/adimlar", s.agentSteps)
	s.handle(g, "/api/ajan/ariza", s.faultState)
	s.handle(p, "/api/ajan/ariza", s.setFault)

	// object storage assets (cached client-side in IndexedDB)
	s.handle(g, "/api/varliklar", s.assetList)
	s.handle(g, "/api/varliklar/{key...}", s.assetGet)
}
