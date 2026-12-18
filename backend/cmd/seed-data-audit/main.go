// Command seed-data-audit audits settlement and road seed files without
// touching any database (port of legacy `node backend/veri-denetimi.js`).
//
//	seed-data-audit <yerlesimler.json> <yollar.json> [-json]
//
// Exit codes: 0 = no errors, 1 = at least one error, 2 = wrong usage.
package main

import (
	"fmt"
	"io"
	"os"

	"github.com/tetha42/code-night/backend/internal/seedaudit"
)

const usage = "Kullanım: seed-data-audit <yerlesimler.json> <yollar.json> [-json]"

func main() { os.Exit(run(os.Args[1:], os.Stdout)) }

// run executes the CLI and returns the process exit code.
func run(args []string, stdout io.Writer) int {
	var files []string
	asJSON := false
	for _, a := range args {
		switch a {
		case "-json", "--json":
			asJSON = true
		default:
			files = append(files, a)
		}
	}
	if len(files) < 2 {
		fmt.Fprintln(stdout, usage)
		return 2
	}
	report := seedaudit.AuditFiles(files[0], files[1])
	if asJSON {
		fmt.Fprintln(stdout, report.IssuesJSON())
	} else {
		fmt.Fprintln(stdout, report.Text())
	}
	if report.HasErrors() {
		return 1
	}
	return 0
}
