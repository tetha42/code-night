#!/usr/bin/env bash
set -euo pipefail
# Runs unit tests with coverage and fails if total coverage is below COVER_MIN (default 70).
cover_min="${COVER_MIN:-70}"
cd backend
go test -covermode=atomic -coverprofile=coverage.out ./...
total="$(go tool cover -func=coverage.out | awk '/^total:/ {gsub("%","",$3); print $3}')"
echo "total coverage: ${total}% (minimum ${cover_min}%)"
if awk -v t="$total" -v m="$cover_min" 'BEGIN { exit !(t+0 < m+0) }'; then
  echo "coverage ${total}% is below ${cover_min}%" >&2
  exit 1
fi
