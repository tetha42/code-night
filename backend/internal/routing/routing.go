// Package routing holds the pure route and reachability algorithms of Kış Kalkanı
// (port of legacy graf.js): Dijkstra nearest-hospital search and multi-source BFS
// village isolation. No database, no HTTP. Roads are bidirectional.
//
// Exported API
//
//	Vehicles:   Vehicle (VehicleStandard,Vehicle4x4), Vehicles(), ParseVehicle(string),
//	            Vehicle.CanUse(status), CostMultiplier(status), RoadCost(Edge)
//	Types:      Edge, Label, Step, RankedHospital, BlockingRoad, NearestResult,
//	            NearestHospitalInput, IsolationOptions
//	Search:     NearestHospital(NearestHospitalInput) (NearestResult, error)
//	            BuildAdjacency(edges, vehicle), Dijkstra(adjacency, source) Labels
//	            CompareRoadIDs(a, b), CompareLabels(x, y), Round2(x), BlockingRoads(...)
//	Isolation:  HospitalIDs(settlements), VillageIDs(settlements), IsolatedVillageIDs(
//	            settlements, edges, IsolationOptions), BuildStoredAdjacency(settlements, edges),
//	            ReachableFrom(adjacency, sources), IsPassable(edge, opts)
//
// Edge.Status must be the road's EFFECTIVE status (risk.EffectiveStatus). Edge JSON
// tags equal the legacy road objects handed to graf.js. Ties are broken
// deterministically: equal cost → lexicographically smaller road-ID sequence;
// equal-cost hospitals → smaller hospital ID.
package routing

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"unicode"

	"github.com/tetha42/code-night/backend/internal/model"
)

// epsilon makes 16.500000001 and 16.5 equal in floating point cost sums.
const epsilon = 1e-9

// Round2 rounds to 2 decimals like JavaScript's Math.round(x*100)/100 (ties toward +∞).
func Round2(x float64) float64 { return math.Floor(x*100+0.5) / 100 }

// Vehicle is a vehicle type. Ambulances are 4x4.
type Vehicle string

// Vehicle types (legacy ARACLAR keys).
const (
	VehicleStandard Vehicle = "standart"
	Vehicle4x4      Vehicle = "4x4"
)

// Vehicles lists all vehicle types in legacy ARACLAR order.
func Vehicles() []Vehicle { return []Vehicle{VehicleStandard, Vehicle4x4} }

// ParseVehicle accepts "standart", "4x4" and "ambulans" (= 4x4), case-insensitively,
// with Turkish casing rules (legacy aracCoz).
func ParseVehicle(input string) (Vehicle, bool) {
	key := strings.Map(unicode.TurkishCase.ToLower, strings.TrimFunc(input, isJSSpace))
	switch key {
	case "standart":
		return VehicleStandard, true
	case "4x4", "ambulans":
		return Vehicle4x4, true
	}
	return "", false
}

func isJSSpace(r rune) bool {
	switch r {
	case '\t', '\n', '\v', '\f', '\r', ' ', 0xFEFF, 0x2028, 0x2029:
		return true
	}
	return unicode.Is(unicode.Zs, r)
}

// CanUse reports whether the vehicle may drive a road with the given effective status.
func (v Vehicle) CanUse(status string) bool {
	switch v {
	case VehicleStandard:
		return status == model.StatusOpen
	case Vehicle4x4:
		return status == model.StatusOpen || status == model.StatusRisky
	}
	return false
}

// CostMultiplier is 1 for open roads and 1.5 for risky ones; closed roads are never routed (+Inf).
func CostMultiplier(status string) float64 {
	switch status {
	case model.StatusOpen:
		return 1
	case model.StatusRisky:
		return 1.5
	}
	return math.Inf(1)
}

// Edge is a road as the router sees it; Status is the EFFECTIVE status.
type Edge struct {
	ID       string  `json:"id"`
	Start    string  `json:"baslangic"`
	End      string  `json:"bitis"`
	LengthKm float64 `json:"uzunluk_km"`
	Status   string  `json:"durum"`
}

// EdgesFromRoads converts model roads (with their current Status) to router edges.
func EdgesFromRoads(roads []model.Road) []Edge {
	edges := make([]Edge, len(roads))
	for i, r := range roads {
		edges[i] = Edge{ID: r.ID, Start: r.Start, End: r.End, LengthKm: r.LengthKm, Status: r.Status}
	}
	return edges
}

// RoadCost is the route cost of one road (length × multiplier).
func RoadCost(e Edge) float64 { return e.LengthKm * CostMultiplier(e.Status) }

// CompareRoadIDs compares road ID sequences lexicographically.
func CompareRoadIDs(a, b []string) int {
	for i := 0; i < len(a) && i < len(b); i++ {
		if a[i] != b[i] {
			if a[i] < b[i] {
				return -1
			}
			return 1
		}
	}
	return len(a) - len(b)
}

// Label is the best known way to a node: cost, kilometres, road IDs and node IDs along the path.
type Label struct {
	Cost    float64
	Km      float64
	RoadIDs []string
	NodeIDs []string
}

// CompareLabels returns negative when x is better: cost first, then road-ID sequence.
func CompareLabels(x, y Label) float64 {
	diff := x.Cost - y.Cost
	if math.Abs(diff) > epsilon {
		return diff
	}
	return float64(CompareRoadIDs(x.RoadIDs, y.RoadIDs))
}

type neighbor struct {
	target string
	edge   Edge
}

// Adjacency maps a node to its neighbors over usable roads.
type Adjacency map[string][]neighbor

// BuildAdjacency adds every road the vehicle may use to both endpoints, neighbors sorted by road ID.
func BuildAdjacency(edges []Edge, vehicle Vehicle) Adjacency {
	adj := Adjacency{}
	for _, e := range edges {
		if !vehicle.CanUse(e.Status) {
			continue
		}
		adj[e.Start] = append(adj[e.Start], neighbor{e.End, e})
		adj[e.End] = append(adj[e.End], neighbor{e.Start, e})
	}
	for _, list := range adj {
		l := list
		sort.SliceStable(l, func(i, j int) bool { return l[i].edge.ID < l[j].edge.ID })
	}
	return adj
}

// Labels is the Dijkstra result: a label per reachable node, in discovery order.
type Labels struct {
	Order  []string
	ByNode map[string]Label
}

// Dijkstra runs the array-scan Dijkstra of the legacy service from source. Selection
// scans nodes in discovery order and keeps the first strictly better label, exactly
// like the JS Map iteration, so results are identical.
func Dijkstra(adj Adjacency, source string) Labels {
	labels := Labels{
		Order:  []string{source},
		ByNode: map[string]Label{source: {NodeIDs: []string{source}, RoadIDs: []string{}}},
	}
	done := map[string]bool{}
	for {
		chosen := ""
		found := false
		var best Label
		for _, node := range labels.Order {
			if done[node] {
				continue
			}
			l := labels.ByNode[node]
			if !found || CompareLabels(l, best) < 0 {
				chosen, best, found = node, l, true
			}
		}
		if !found {
			return labels
		}
		done[chosen] = true
		for _, nb := range adj[chosen] {
			if done[nb.target] {
				continue
			}
			next := Label{
				Cost:    best.Cost + RoadCost(nb.edge),
				Km:      best.Km + nb.edge.LengthKm,
				RoadIDs: appendCopy(best.RoadIDs, nb.edge.ID),
				NodeIDs: appendCopy(best.NodeIDs, nb.target),
			}
			old, exists := labels.ByNode[nb.target]
			if !exists {
				labels.Order = append(labels.Order, nb.target)
			}
			if !exists || CompareLabels(next, old) < 0 {
				labels.ByNode[nb.target] = next
			}
		}
	}
}

func appendCopy(s []string, v string) []string {
	out := make([]string, len(s)+1)
	copy(out, s)
	out[len(s)] = v
	return out
}

// Step is one leg of a route (legacy adimlar entry).
type Step struct {
	Road       string  `json:"yol"`
	From       string  `json:"nereden"`
	To         string  `json:"nereye"`
	LengthKm   float64 `json:"uzunluk_km"`
	Status     string  `json:"durum"`
	Multiplier float64 `json:"carpan"`
	Cost       float64 `json:"maliyet"`
}

// RankedHospital is a reachable hospital with its cost, cheapest first.
type RankedHospital struct {
	Hospital string   `json:"hastane"`
	Cost     float64  `json:"maliyet"`
	Roads    []string `json:"yollar"`
}

// BlockingRoad is a road that connects the reachable region to the outside but is
// unusable for the vehicle — the answer to "why unreachable?".
type BlockingRoad struct {
	ID     string `json:"id"`
	Start  string `json:"baslangic"`
	End    string `json:"bitis"`
	Status string `json:"durum"`
}

// BlockingRoads lists unusable roads crossing the boundary of the reached node set, sorted by ID.
func BlockingRoads(edges []Edge, reached map[string]bool, vehicle Vehicle) []BlockingRoad {
	out := []BlockingRoad{}
	for _, e := range edges {
		if reached[e.Start] != reached[e.End] && !vehicle.CanUse(e.Status) {
			out = append(out, BlockingRoad{e.ID, e.Start, e.End, e.Status})
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// NearestResult is the outcome of NearestHospital. Target/Cost/Km are nil when unreachable.
// For unreachable results Reached and BlockingRoads are filled; otherwise they are empty.
type NearestResult struct {
	Reachable     bool             `json:"ulasilabilir"`
	Target        *string          `json:"hedef"`
	Cost          *float64         `json:"maliyet"`
	Km            *float64         `json:"km"`
	Roads         []string         `json:"yollar"`
	Nodes         []string         `json:"dugumler"`
	Steps         []Step           `json:"adimlar"`
	Ranking       []RankedHospital `json:"siralama"`
	Reached       []string         `json:"erisilen,omitempty"`
	BlockingRoads []BlockingRoad   `json:"engelleyen_yollar,omitempty"`
}

// NearestHospitalInput is the input of NearestHospital. Hospitals are hospital settlement IDs.
type NearestHospitalInput struct {
	Source    string
	Vehicle   Vehicle
	Roads     []Edge
	Hospitals []string
}

// NearestHospital finds the cheapest route from Source to any hospital (legacy enYakinHastane).
// A source that is a hospital costs 0 with an empty road list. An unknown vehicle is an error.
func NearestHospital(in NearestHospitalInput) (NearestResult, error) {
	if in.Vehicle != VehicleStandard && in.Vehicle != Vehicle4x4 {
		return NearestResult{}, fmt.Errorf("Bilinmeyen araç tipi: %s", in.Vehicle)
	}
	labels := Dijkstra(BuildAdjacency(in.Roads, in.Vehicle), in.Source)

	type candidate struct {
		hospital string
		label    Label
	}
	var ranked []candidate
	for _, h := range in.Hospitals {
		if l, ok := labels.ByNode[h]; ok {
			ranked = append(ranked, candidate{h, l})
		}
	}
	sort.SliceStable(ranked, func(i, j int) bool {
		p, q := ranked[i], ranked[j]
		if diff := p.label.Cost - q.label.Cost; math.Abs(diff) > epsilon {
			return diff < 0
		}
		if p.hospital != q.hospital {
			return p.hospital < q.hospital
		}
		return CompareRoadIDs(p.label.RoadIDs, q.label.RoadIDs) < 0
	})

	if len(ranked) == 0 {
		reached := make(map[string]bool, len(labels.Order))
		ids := make([]string, 0, len(labels.Order))
		for _, n := range labels.Order {
			reached[n] = true
			ids = append(ids, n)
		}
		sort.Strings(ids)
		return NearestResult{
			Roads: []string{}, Nodes: []string{}, Steps: []Step{}, Ranking: []RankedHospital{},
			Reached: ids, BlockingRoads: BlockingRoads(in.Roads, reached, in.Vehicle),
		}, nil
	}

	best := ranked[0]
	byID := make(map[string]Edge, len(in.Roads))
	for _, e := range in.Roads {
		byID[e.ID] = e
	}
	steps := make([]Step, len(best.label.RoadIDs))
	for i, id := range best.label.RoadIDs {
		e := byID[id]
		steps[i] = Step{
			Road: id, From: best.label.NodeIDs[i], To: best.label.NodeIDs[i+1], LengthKm: e.LengthKm,
			Status: e.Status, Multiplier: CostMultiplier(e.Status), Cost: Round2(RoadCost(e)),
		}
	}
	ranking := make([]RankedHospital, len(ranked))
	for i, c := range ranked {
		ranking[i] = RankedHospital{Hospital: c.hospital, Cost: Round2(c.label.Cost), Roads: c.label.RoadIDs}
	}
	target, cost, km := best.hospital, Round2(best.label.Cost), Round2(best.label.Km)
	return NearestResult{
		Reachable: true, Target: &target, Cost: &cost, Km: &km,
		Roads: best.label.RoadIDs, Nodes: best.label.NodeIDs, Steps: steps, Ranking: ranking,
	}, nil
}
