package service_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/tetha42/code-night/backend/internal/model"
	"github.com/tetha42/code-night/backend/internal/risk"
)

// fakeCore re-implements the core's /ic/* contract on top of the REAL risk and routing
// packages and the seed data, so expected values (K06/4x4/10 → Y18,Y17, cost 17) are
// realistic. Tests tweak it through the exported-looking fields below.
type fakeCore struct {
	*httptest.Server
	Key string

	mu       sync.Mutex
	Requests []coreRequest
	// knobs (guard with Set*)
	weatherOutage bool
	delay         time.Duration
	broken        map[string]bool
}

type coreRequest struct {
	Method, Path, Query, Key string
	Body                     map[string]any // decoded JSON body (nil if none)
}

type seedWeather struct {
	District     string  `json:"ilce"`
	Time         string  `json:"zaman"`
	Hour         int     `json:"saat"`
	SnowCm       float64 `json:"kar_cm"`
	WindKmh      float64 `json:"ruzgar_kmh"`
	TemperatureC float64 `json:"sicaklik_c"`
}

type seedData struct {
	settlements []model.Settlement
	byID        map[string]model.Settlement
	roads       []model.Road
	weather     []seedWeather
}

var (
	seedOnce sync.Once
	seed     seedData
)

func loadSeed(t testing.TB) seedData {
	seedOnce.Do(func() {
		_, file, _, _ := runtime.Caller(0)
		dir := filepath.Join(filepath.Dir(file), "..", "..", "..", "..", "data", "seed")
		read := func(name string, v any) {
			raw, err := os.ReadFile(filepath.Join(dir, name))
			if err != nil {
				panic(err)
			}
			if err := json.Unmarshal(raw, v); err != nil {
				panic(err)
			}
		}
		var s struct {
			Centers  []model.Settlement `json:"merkezler"`
			Villages []model.Settlement `json:"koyler"`
		}
		read("yerlesimler.json", &s)
		for _, c := range s.Centers {
			c.Kind, c.HasHospital, c.Population = model.KindCenter, true, nil
			seed.settlements = append(seed.settlements, c)
		}
		for _, v := range s.Villages {
			v.Kind = model.KindVillage
			seed.settlements = append(seed.settlements, v)
		}
		seed.byID = map[string]model.Settlement{}
		for _, s := range seed.settlements {
			seed.byID[s.ID] = s
		}
		read("yollar.json", &seed.roads)
		for i := range seed.roads {
			seed.roads[i].StartName = seed.byID[seed.roads[i].Start].Name
			seed.roads[i].EndName = seed.byID[seed.roads[i].End].Name
		}
		sort.Slice(seed.roads, func(i, j int) bool { return seed.roads[i].ID < seed.roads[j].ID })
		read("hava.json", &seed.weather)
		for i := range seed.weather {
			seed.weather[i].Hour, _ = strconv.Atoi(seed.weather[i].Time[11:13])
		}
	})
	return seed
}

func newFakeCore(t *testing.T, key string) *fakeCore {
	t.Helper()
	loadSeed(t)
	f := &fakeCore{Key: key, broken: map[string]bool{}}
	f.Server = httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(f.Server.Close)
	return f
}

// Reset clears recorded requests and knobs.
func (f *fakeCore) Reset() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.Requests, f.weatherOutage, f.delay, f.broken = nil, false, 0, map[string]bool{}
}

func (f *fakeCore) SetWeatherOutage(v bool)  { f.mu.Lock(); f.weatherOutage = v; f.mu.Unlock() }
func (f *fakeCore) SetDelay(d time.Duration) { f.mu.Lock(); f.delay = d; f.mu.Unlock() }
func (f *fakeCore) Break(path string)        { f.mu.Lock(); f.broken[path] = true; f.mu.Unlock() }
func (f *fakeCore) Unbreak()                 { f.mu.Lock(); f.broken = map[string]bool{}; f.mu.Unlock() }

// Calls returns recorded requests to one path.
func (f *fakeCore) Calls(path string) []coreRequest {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []coreRequest
	for _, r := range f.Requests {
		if r.Path == path {
			out = append(out, r)
		}
	}
	return out
}

type apiErr struct {
	status int
	msg    string
}

func (f *fakeCore) serve(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	var rawBody json.RawMessage
	if r.Body != nil {
		buf := make([]byte, 0, 1024)
		tmp := make([]byte, 4096)
		for {
			n, err := r.Body.Read(tmp)
			buf = append(buf, tmp[:n]...)
			if err != nil {
				break
			}
		}
		if len(buf) > 0 {
			rawBody = buf
			_ = json.Unmarshal(buf, &body)
		}
	}
	f.mu.Lock()
	f.Requests = append(f.Requests, coreRequest{r.Method, r.URL.Path, r.URL.RawQuery, r.Header.Get("X-Servis-Anahtari"), body})
	delay, outage, broken := f.delay, f.weatherOutage, f.broken[r.URL.Path]
	f.mu.Unlock()
	if delay > 0 {
		time.Sleep(delay)
	}
	reply := func(status int, v any) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(v)
	}
	fail := func(e apiErr) {
		reply(e.status, map[string]any{"hata": map[string]any{"kod": e.status, "mesaj": e.msg}})
	}
	if r.URL.Path == "/health" {
		reply(200, map[string]any{"ok": true, "servis": "cekirdek"})
		return
	}
	if r.Header.Get("X-Servis-Anahtari") != f.Key {
		fail(apiErr{401, "Servis anahtarı eksik ya da yanlış."})
		return
	}
	if broken {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte("<html>bozuk</html>"))
		return
	}
	var (
		out any
		err *apiErr
	)
	switch r.Method + " " + r.URL.Path {
	case "GET /ic/yerlesimler":
		out = f.settlementList()
	case "GET /ic/yollar":
		out = seed.roads
	case "GET /ic/hava":
		out, err = f.weatherAnswer(r.URL.Query().Get("saat"), r.URL.Query().Has("saat"), outage)
	case "POST /ic/rota":
		out, err = f.route(body, rawBody, outage)
	case "POST /ic/risk":
		out, err = f.riskAnswer(body, rawBody, outage)
	case "POST /ic/koyler":
		out, err = f.villages(body, rawBody, outage)
	default:
		err = &apiErr{404, "Bulunamadı: " + r.Method + " " + r.URL.Path}
	}
	if err != nil {
		fail(*err)
		return
	}
	reply(200, out)
}

func (f *fakeCore) settlementList() []map[string]any {
	out := []map[string]any{}
	for _, s := range seed.settlements {
		out = append(out, map[string]any{"id": s.ID, "ad": s.Name, "ilce": s.District, "tur": s.Kind, "hastane": s.HasHospital})
	}
	return out
}

func (f *fakeCore) weatherAnswer(param string, present, outage bool) (any, *apiErr) {
	if outage {
		return nil, &apiErr{503, "Hava verisi alınamıyor."}
	}
	if !present {
		return map[string]any{"kayitlar": seed.weather}, nil
	}
	hour, ok := risk.ParseHour(param)
	if !ok {
		return nil, &apiErr{400, "Geçersiz saat: " + param}
	}
	records := []seedWeather{}
	for _, k := range seed.weather {
		if k.Hour == hour {
			records = append(records, k)
		}
	}
	return map[string]any{"saat": hour, "saat_metni": risk.HourText(hour), "zaman": risk.TimeText(hour), "kayitlar": records}, nil
}
