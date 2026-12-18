#!/usr/bin/env bash
set -euo pipefail
# The repository root may only contain Makefile, README.md, LICENSE (+ .git, .github dirs).
failed=0
for entry in * .[!.]* ; do
  [[ -e "$entry" ]] || continue
  case "$entry" in
    Makefile|README.md|LICENSE) ;;
    .git|.github) [[ -d "$entry" || "$entry" == .git ]] || { echo "unexpected: $entry" >&2; failed=1; } ;;
    backend|frontend|scripts|deploy|data|docs) [[ -d "$entry" ]] || { echo "not a directory: $entry" >&2; failed=1; } ;;
    *) echo "unexpected root entry: $entry" >&2; failed=1 ;;
  esac
done
[[ "$failed" -eq 0 ]] && echo "root layout ok"
exit "$failed"
