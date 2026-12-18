#!/usr/bin/env bash
set -euo pipefail
# Verifies that the tools required for development are installed.
required=(go git make docker)
missing=0
for tool in "${required[@]}"; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "MISSING required tool: $tool" >&2
    missing=1
  fi
done
if command -v node >/dev/null 2>&1; then
  echo "node: $(node --version)"
else
  echo "MISSING required tool: node (frontend tests)" >&2
  missing=1
fi
if command -v shellcheck >/dev/null 2>&1; then
  echo "shellcheck: present"
else
  echo "note: shellcheck not installed (use docker run koalaman/shellcheck:stable)"
fi
if command -v go >/dev/null 2>&1; then
  echo "go: $(go version)"
fi
if docker compose version >/dev/null 2>&1; then
  echo "docker compose: present"
else
  echo "MISSING required tool: docker compose plugin" >&2
  missing=1
fi
exit "$missing"
