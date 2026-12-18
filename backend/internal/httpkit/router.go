package httpkit

import (
	"net/http"
	"net/url"
	"strings"
)

// Ctx is what a handler gets: the raw request plus decoded path params and query.
type Ctx struct {
	W      http.ResponseWriter
	R      *http.Request
	Params map[string]string
	Query  url.Values
}

// Handler returns the value to serialize as JSON (or a *RawResponse), or an error.
type Handler func(c *Ctx) (any, error)

type segment struct {
	literal  string
	param    string // {name}
	catchAll bool   // {name...}: the rest of the path (at least one segment)
}

type route struct {
	method   string
	segments []segment
	handler  Handler
}

// Guard runs before route lookup for the paths it matches, so it can answer 401
// instead of leaking which routes exist (legacy: key check before 404/405).
type Guard struct {
	Match func(path string) bool
	Check func(r *http.Request) error
}

// Router matches "/api/yollar/{id}/durum" style patterns. Unknown path → JSON 404,
// known path with another method → JSON 405 with Allow. Trailing slashes are ignored.
type Router struct {
	routes []route
	guards []Guard
}

// NewRouter creates an empty router.
func NewRouter() *Router { return &Router{} }

// Handle registers a route. Pattern segments: literal, {param}, or {rest...} (last).
func (rt *Router) Handle(method, pattern string, h Handler) {
	var segs []segment
	for _, part := range strings.Split(strings.Trim(pattern, "/"), "/") {
		switch {
		case strings.HasPrefix(part, "{") && strings.HasSuffix(part, "...}"):
			segs = append(segs, segment{param: part[1 : len(part)-4], catchAll: true})
		case strings.HasPrefix(part, "{") && strings.HasSuffix(part, "}"):
			segs = append(segs, segment{param: part[1 : len(part)-1]})
		default:
			segs = append(segs, segment{literal: part})
		}
	}
	rt.routes = append(rt.routes, route{method: method, segments: segs, handler: h})
}

// AddGuard registers a pre-lookup guard.
func (rt *Router) AddGuard(g Guard) { rt.guards = append(rt.guards, g) }

// NormalizePath drops trailing slashes: /api/yollar/ == /api/yollar ("/" stays).
func NormalizePath(p string) string {
	if len(p) > 1 {
		if t := strings.TrimRight(p, "/"); t != "" {
			return t
		}
		return "/"
	}
	return p
}

func (rt *Router) matchRoute(rte route, parts []string) (map[string]string, bool, error) {
	params := map[string]string{}
	for i, seg := range rte.segments {
		if seg.catchAll {
			if i >= len(parts) {
				return nil, false, nil
			}
			dec, err := url.PathUnescape(strings.Join(parts[i:], "/"))
			if err != nil {
				return nil, false, BadRequest("URL kodlaması bozuk.")
			}
			params[seg.param] = dec
			return params, true, nil
		}
		if i >= len(parts) {
			return nil, false, nil
		}
		if seg.param != "" {
			dec, err := url.PathUnescape(parts[i])
			if err != nil {
				return nil, false, BadRequest("URL kodlaması bozuk.")
			}
			params[seg.param] = dec
		} else if parts[i] != seg.literal {
			return nil, false, nil
		}
	}
	return params, len(parts) == len(rte.segments), nil
}

// Lookup finds the handler for method+escapedPath (404/405/400 as *Error).
func (rt *Router) Lookup(method, escapedPath string) (Handler, map[string]string, error) {
	parts := strings.Split(strings.Trim(escapedPath, "/"), "/")
	var allowed []string
	for _, rte := range rt.routes {
		params, ok, err := rt.matchRoute(rte, parts)
		if err != nil {
			return nil, nil, err
		}
		if !ok {
			continue
		}
		if rte.method == method {
			return rte.handler, params, nil
		}
		allowed = appendUnique(allowed, rte.method)
	}
	if len(allowed) > 0 {
		allow := strings.Join(append(allowed, http.MethodOptions), ", ")
		e := NewError(http.StatusMethodNotAllowed,
			"Bu adreste "+method+" yöntemi desteklenmiyor. İzinli: "+allow+".")
		e.Headers = map[string]string{"Allow": allow}
		return nil, nil, e
	}
	return nil, nil, NotFound("API adresi bulunamadı: " + method + " " + decodedOrRaw(escapedPath))
}

func decodedOrRaw(p string) string {
	if d, err := url.PathUnescape(p); err == nil {
		return d
	}
	return p
}

func appendUnique(list []string, v string) []string {
	for _, x := range list {
		if x == v {
			return list
		}
	}
	return append(list, v)
}

// Serve runs guards, lookup and handler, and writes the answer. path is the already
// normalized escaped path.
func (rt *Router) Serve(w http.ResponseWriter, r *http.Request, path string) {
	for _, g := range rt.guards {
		if g.Match(path) {
			if err := g.Check(r); err != nil {
				WriteError(w, r, err)
				return
			}
		}
	}
	h, params, err := rt.Lookup(r.Method, path)
	if err != nil {
		WriteError(w, r, err)
		return
	}
	value, err := h(&Ctx{W: w, R: r, Params: params, Query: r.URL.Query()})
	Respond(w, r, value, err)
}

// ServeHTTP makes Router an http.Handler for API-only use.
func (rt *Router) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	rt.Serve(w, r, NormalizePath(r.URL.EscapedPath()))
}
