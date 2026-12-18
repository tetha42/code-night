// Package buildinfo exposes version metadata injected at link time:
//
//	go build -ldflags "-X github.com/tetha42/code-night/backend/internal/buildinfo.Version=v1.2.3 \
//	  -X github.com/tetha42/code-night/backend/internal/buildinfo.Commit=abc123 \
//	  -X github.com/tetha42/code-night/backend/internal/buildinfo.Date=2026-12-18T00:00:00Z"
package buildinfo

// Values overwritten by -ldflags at release build time.
var (
	Version = "dev"
	Commit  = "unknown"
	Date    = "unknown"
)

// Info is the JSON shape served by health/version endpoints.
type Info struct {
	Version string `json:"surum"`
	Commit  string `json:"commit"`
	Date    string `json:"derleme_tarihi"`
}

// Current returns the build metadata of the running binary.
func Current() Info { return Info{Version: Version, Commit: Commit, Date: Date} }
