package routing

import (
	"sort"

	"github.com/tetha42/code-night/backend/internal/model"
)

// HospitalIDs returns the sorted IDs of settlements with a hospital or that are district centers.
func HospitalIDs(settlements []model.Settlement) []string {
	ids := []string{}
	for _, s := range settlements {
		if s.HasHospitalOrCenter() {
			ids = append(ids, s.ID)
		}
	}
	sort.Strings(ids)
	return ids
}

// VillageIDs returns the sorted IDs of all villages.
func VillageIDs(settlements []model.Settlement) []string {
	ids := []string{}
	for _, s := range settlements {
		if s.Kind == model.KindVillage {
			ids = append(ids, s.ID)
		}
	}
	sort.Strings(ids)
	return ids
}

// StoredAdjacency is a plain node → neighbor-node list over stored (not weather) roads.
type StoredAdjacency map[string][]string

// BuildStoredAdjacency connects settlements by roads in both directions (legacy kayitliKomsuluk).
// Roads with an unknown endpoint are ignored.
func BuildStoredAdjacency(settlements []model.Settlement, edges []Edge) StoredAdjacency {
	adj := make(StoredAdjacency, len(settlements))
	for _, s := range settlements {
		adj[s.ID] = []string{}
	}
	for _, e := range edges {
		_, okStart := adj[e.Start]
		_, okEnd := adj[e.End]
		if !okStart || !okEnd {
			continue
		}
		adj[e.Start] = append(adj[e.Start], e.End)
		adj[e.End] = append(adj[e.End], e.Start)
	}
	return adj
}

// ReachableFrom is a multi-source BFS: every node reachable from the sources (legacy bfs).
func ReachableFrom(adj StoredAdjacency, sources []string) map[string]bool {
	reached := make(map[string]bool, len(sources))
	queue := make([]string, 0, len(sources))
	for _, s := range sources {
		if !reached[s] {
			reached[s] = true
			queue = append(queue, s)
		}
	}
	for i := 0; i < len(queue); i++ {
		for _, next := range adj[queue[i]] {
			if !reached[next] {
				reached[next] = true
				queue = append(queue, next)
			}
		}
	}
	return reached
}

// IsolationOptions simulates changes: roads in Open are always open, roads in Close
// are always closed (Open wins).
type IsolationOptions struct {
	Close map[string]bool
	Open  map[string]bool
}

// IsPassable reports whether the road can be driven in the simulation (legacy gecilebilirMi).
func IsPassable(e Edge, opts IsolationOptions) bool {
	if opts.Open[e.ID] {
		return true
	}
	if opts.Close[e.ID] {
		return false
	}
	return e.Status != model.StatusClosed
}

// IsolatedVillageIDs returns the sorted IDs of villages that cannot reach any hospital
// over passable roads (legacy izoleKoyIdleri). Risky roads are passable.
func IsolatedVillageIDs(settlements []model.Settlement, edges []Edge, opts IsolationOptions) []string {
	passable := make([]Edge, 0, len(edges))
	for _, e := range edges {
		if IsPassable(e, opts) {
			passable = append(passable, e)
		}
	}
	reached := ReachableFrom(BuildStoredAdjacency(settlements, passable), HospitalIDs(settlements))
	isolated := []string{}
	for _, s := range settlements {
		if s.Kind == model.KindVillage && !reached[s.ID] {
			isolated = append(isolated, s.ID)
		}
	}
	sort.Strings(isolated)
	return isolated
}
