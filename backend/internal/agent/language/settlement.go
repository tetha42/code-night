package language

import (
	"encoding/json"
	"regexp"
	"sort"
	"strings"
)

// Settlement is the part of a settlement the matcher needs.
type Settlement struct {
	ID       string `json:"id"`
	Name     string `json:"ad"`
	District string `json:"ilce,omitempty"`
	Kind     string `json:"tur,omitempty"`
	Hospital bool   `json:"hastane"`
}

// SettlementMatch is one settlement found in a question (yerlesimleriBul item).
type SettlementMatch struct {
	ID       string
	Name     string
	Ablative bool   // "-dan/-den": where from (ayrilma)
	Dative   bool   // "-a/-e": where to (yonelme)
	Offset   int    // byte offset of first mention
	Distance int    // 0 = exact, >0 = typo-tolerant match
	Written  string // the simplified word as written (yazilan)
}

// ParseSettlements reads either accepted JSON shape: the /ic/yerlesimler array or
// the seed object {"merkezler": [...], "koyler": [...]}. Port of yerlesimListesi.
func ParseSettlements(raw []byte) ([]Settlement, error) {
	trimmed := strings.TrimSpace(string(raw))
	if strings.HasPrefix(trimmed, "[") {
		var list []Settlement
		err := json.Unmarshal(raw, &list)
		return list, err
	}
	var seed struct {
		Centers  []Settlement `json:"merkezler"`
		Villages []Settlement `json:"koyler"`
	}
	if err := json.Unmarshal(raw, &seed); err != nil {
		return nil, err
	}
	return SettlementsFromSeed(seed.Centers, seed.Villages), nil
}

// SettlementsFromSeed applies the seed defaults (centers have a hospital, villages do not).
func SettlementsFromSeed(centers, villages []Settlement) []Settlement {
	list := make([]Settlement, 0, len(centers)+len(villages))
	for _, c := range centers {
		c.Kind, c.Hospital = "merkez", true
		list = append(list, c)
	}
	for _, v := range villages {
		v.Kind, v.Hospital = "koy", false
		list = append(list, v)
	}
	return list
}

type nameKey struct {
	owner int // index into the settlement list (object identity in the JS twin)
	key   string
}

// nameKeys lists the single-word search keys of a name; "Bitlis Merkez" → "bitlis".
func nameKeys(name string) []string {
	var parts []string
	for _, p := range strings.FieldsFunc(Simplify(name), func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9')
	}) {
		parts = append(parts, p)
	}
	var keys []string
	add := func(k string) {
		for _, e := range keys {
			if e == k {
				return
			}
		}
		keys = append(keys, k)
	}
	if len(parts) == 1 {
		add(parts[0])
	} else {
		for _, p := range parts {
			if p != "merkez" {
				add(p)
			}
		}
	}
	return keys
}

// Inflection suffixes (simplified), longest first. Legacy also lists "nın"/"mı",
// which can never occur in simplified text (ı → i), so they are omitted.
var suffixes = func() []string {
	list := []string{
		"ndakiler", "ndekiler", "dakiler", "dekiler", "takiler", "tekiler",
		"ndaki", "ndeki", "daki", "deki", "taki", "teki", "ndan", "nden", "nin", "nun",
		"dan", "den", "tan", "ten", "nda", "nde", "yla", "yle", "yi", "yu", "ya", "ye", "na", "ne",
		"da", "de", "ta", "te", "la", "le", "in", "un", "ni", "nu", "a", "e", "i", "u", "",
	}
	sort.SliceStable(list, func(p, q int) bool { return len(list[p]) > len(list[q]) })
	return list
}()

var (
	ablativeSuffixes = map[string]bool{"ndan": true, "nden": true, "dan": true, "den": true, "tan": true, "ten": true}
	dativeSuffixes   = map[string]bool{"ya": true, "ye": true, "na": true, "ne": true, "a": true, "e": true}
)

type stemCandidate struct{ stem, suffix string }

func stemCandidates(word string) []stemCandidate {
	var out []stemCandidate
	for _, s := range suffixes {
		if len(word)-len(s) < 3 || !strings.HasSuffix(word, s) {
			continue
		}
		out = append(out, stemCandidate{word[:len(word)-len(s)], s})
	}
	return out
}

// stemEquals handles consonant softening: "ovacig" (from Ovacığa) equals "ovacik".
func stemEquals(stem, name string) bool {
	if stem == name {
		return true
	}
	if len(stem) != len(name) || len(stem) == 0 {
		return false
	}
	soft := map[byte]byte{'g': 'k', 'b': 'p', 'd': 't'}
	return soft[stem[len(stem)-1]] == name[len(name)-1] && stem[:len(stem)-1] == name[:len(name)-1]
}

// Words of the parser itself must never be fuzzy-matched to place names.
var stopWords = func() map[string]bool {
	set := map[string]bool{}
	for _, w := range strings.Fields(`saat sabah aksam gece ogle oglen ogleden sonra yarisi yol yolu yollar yollari yoldan
  hangi hastane hastaneye hastanesine ambulans arac araci araba binek taksi otomobil standart kapali kapalimi
  acik acikmi riskli durum durumu nasil gider gidebilir gitmek ulasir ulasabilir ulasamiyor koy koyler
  koyleri merkez merkezden cikarsa cikar cikan giderse rota rotasi en yakin kac numarali nolu hasta
  icin ile ve veya mi mu var yok gelir gelen yolda yolun yollarin arazi dort ceker kadar
  saatte saatinde simdi bugun yarin`) {
		set[w] = true
	}
	return set
}()

type wordMatch struct {
	owner    int
	suffix   string
	distance int
}

func hasDigit(s string) bool { return strings.ContainsAny(s, "0123456789") }

// matchWord maps one word to a settlement: exact (with softening) first, then
// typo-tolerant when exactly one settlement is closest. Port of yerlesimEsle.
func matchWord(word string, candidates []nameKey) (wordMatch, bool) {
	if len(word) < 3 {
		return wordMatch{}, false
	}
	stems := stemCandidates(word)
	for _, st := range stems {
		for _, c := range candidates {
			if stemEquals(st.stem, c.key) {
				return wordMatch{c.owner, st.suffix, 0}, true
			}
		}
	}
	if stopWords[word] || hasDigit(word) {
		return wordMatch{}, false
	}
	var best wordMatch
	haveBest, tie := false, false
	for _, st := range stems {
		if len(st.stem) < 4 {
			continue
		}
		for _, c := range candidates {
			if st.stem[0] != c.key[0] {
				continue
			}
			d := EditDistance(st.stem, c.key)
			if d == 0 || d > ErrorThreshold(len(c.key)) {
				continue
			}
			switch {
			case !haveBest || d < best.distance || (d == best.distance && len(st.suffix) > len(best.suffix) && c.owner == best.owner):
				tie = haveBest && d == best.distance && c.owner != best.owner
				best, haveBest = wordMatch{c.owner, st.suffix, d}, true
			case d == best.distance && c.owner != best.owner:
				tie = true
			}
		}
	}
	return best, haveBest && !tie
}

var (
	definitionWord = regexp.MustCompile(`^(koy|ilce|merkez|kasaba|belde|mahalle)`)
	dativeEnding   = regexp.MustCompile(`(ye|ya|ne|na)$`)
	villageID      = regexp.MustCompile(`^(k\d{2})([a-z]*)$`)
)

// FindSettlements returns every settlement mentioned in simplified text in order
// of first mention: inflected ("Taşlıyamaç'tan"), misspelled, or by id ("K06").
// Port of yerlesimleriBul.
func FindSettlements(simple string, settlements []Settlement) []SettlementMatch {
	var candidates []nameKey
	byID := map[string]int{}
	centerIndex := -1
	for i, s := range settlements {
		for _, k := range nameKeys(s.Name) {
			candidates = append(candidates, nameKey{i, k})
		}
		byID[Simplify(s.ID)] = i
		if s.ID == "M" && centerIndex < 0 {
			centerIndex = i
		}
	}
	found := map[string]*SettlementMatch{}
	var order []string
	var previous *SettlementMatch
	for _, w := range Words(simple) {
		if previous != nil && definitionWord.MatchString(w.Text) {
			for suffix := range ablativeSuffixes {
				if strings.HasSuffix(w.Text, suffix) {
					previous.Ablative = true
				}
			}
			if dativeEnding.MatchString(w.Text) {
				previous.Dative = true
			}
			previous = nil
			continue
		}
		match, ok := wordMatch{}, false
		if m := villageID.FindStringSubmatch(w.Text); m != nil {
			if idx, has := byID[m[1]]; has {
				match, ok = wordMatch{idx, m[2], 0}, true
			}
		}
		if !ok && strings.HasPrefix(w.Text, "merkez") && centerIndex >= 0 {
			match, ok = wordMatch{centerIndex, w.Text[6:], 0}, true
		}
		if !ok {
			match, ok = matchWord(w.Text, candidates)
		}
		if !ok {
			previous = nil
			continue
		}
		s := settlements[match.owner]
		rec := found[s.ID]
		if rec == nil {
			rec = &SettlementMatch{ID: s.ID, Name: s.Name, Offset: w.Offset, Distance: match.distance, Written: w.Text}
			found[s.ID] = rec
			order = append(order, s.ID)
		}
		if ablativeSuffixes[match.suffix] {
			rec.Ablative = true
		}
		if dativeSuffixes[match.suffix] {
			rec.Dative = true
		}
		previous = rec
	}
	out := make([]SettlementMatch, 0, len(order))
	for _, id := range order {
		out = append(out, *found[id])
	}
	sort.SliceStable(out, func(p, q int) bool { return out[p].Offset < out[q].Offset })
	return out
}
