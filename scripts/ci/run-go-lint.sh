#!/usr/bin/env bash
set -euo pipefail
# Runs gofmt check, go vet, staticcheck, govulncheck and golangci-lint (pinned versions).
STATICCHECK_VERSION="${STATICCHECK_VERSION:-v0.8.2}"
GOVULNCHECK_VERSION="${GOVULNCHECK_VERSION:-v1.11.0}"
GOLANGCI_LINT_VERSION="${GOLANGCI_LINT_VERSION:-v2.16.0}"
cd backend
unformatted="$(gofmt -l .)"
if [[ -n "$unformatted" ]]; then
  echo "gofmt: files need formatting:" >&2
  echo "$unformatted" >&2
  exit 1
fi
go vet ./...
go run "honnef.co/go/tools/cmd/staticcheck@${STATICCHECK_VERSION}" ./...
go run "golang.org/x/vuln/cmd/govulncheck@${GOVULNCHECK_VERSION}" ./...
go run "github.com/golangci/golangci-lint/v2/cmd/golangci-lint@${GOLANGCI_LINT_VERSION}" run ./...
