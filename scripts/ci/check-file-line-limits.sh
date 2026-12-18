#!/usr/bin/env bash
set -euo pipefail
# Source file size policy: fail above 400 lines, warn below 250 lines.
max_lines="${MAX_LINES:-400}"
min_lines="${MIN_LINES:-250}"
failed=0
warned=0
while IFS= read -r file; do
  lines="$(wc -l < "$file")"
  if (( lines > max_lines )); then
    echo "FAIL ${file}: ${lines} lines (max ${max_lines})" >&2
    failed=1
  elif (( lines < min_lines )); then
    echo "warn ${file}: ${lines} lines (< ${min_lines})"
    warned=$((warned + 1))
  fi
done < <(find backend frontend scripts -type f \
  \( -name '*.go' -o -name '*.js' -o -name '*.mjs' -o -name '*.sh' -o -name '*.css' \) \
  -not -path '*/testdata/*' -not -path '*/node_modules/*' \
  -not -name 'precache-manifest*' -not -name '*.generated.js' | sort)
echo "line-limit check done (${warned} warning(s))"
exit "$failed"
