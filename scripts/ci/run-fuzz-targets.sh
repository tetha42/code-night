#!/usr/bin/env bash
set -euo pipefail
# Auto-discovers every Fuzz* target in backend/ and fuzzes each for FUZZTIME (default 10s).
fuzztime="${FUZZTIME:-10s}"
cd backend
found=0
while IFS= read -r file; do
  pkg_dir="$(dirname "$file")"
  while IFS= read -r target; do
    found=$((found + 1))
    echo "==> fuzz ${pkg_dir} ${target} (${fuzztime})"
    go test "./${pkg_dir#./}" -run '^$' -fuzz "^${target}\$" -fuzztime "$fuzztime"
  done < <(grep -ho '^func \(Fuzz[A-Za-z0-9_]*\)' "$file" | sed 's/^func //')
done < <(grep -rl --include='*_test.go' '^func Fuzz' . || true)
echo "fuzzed ${found} target(s)"
