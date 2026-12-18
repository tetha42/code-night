#!/usr/bin/env bash
set -euo pipefail
# Prints a markdown changelog of commits since the previous tag (or all, if none).
# Usage: generate-changelog.sh [<tag>]   (default: HEAD)
ref="${1:-HEAD}"
previous="$(git describe --tags --abbrev=0 "${ref}^" 2>/dev/null || true)"
range="${ref}"
[[ -n "$previous" ]] && range="${previous}..${ref}"
echo "## Changes (${previous:-initial} → ${ref})"
echo
git log --no-merges --pretty='- %s (%h)' "$range"
