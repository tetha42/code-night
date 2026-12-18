#!/usr/bin/env bash
set -euo pipefail
# Creates an annotated semver tag after validation. Pushes only when PUSH=1.
# Usage: VERSION=vX.Y.Z create-release-tag.sh
version="${VERSION:-${1:-}}"
if [[ ! "$version" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$ ]]; then
  echo "VERSION must look like vX.Y.Z (got '${version}')" >&2
  exit 1
fi
if [[ -n "$(git status --porcelain)" ]]; then
  echo "working tree is not clean; commit or stash first" >&2
  exit 1
fi
if git rev-parse -q --verify "refs/tags/${version}" >/dev/null; then
  echo "tag ${version} already exists" >&2
  exit 1
fi
notes="$(bash scripts/release/generate-changelog.sh HEAD)"
git tag -a "$version" -m "Release ${version}" -m "$notes"
echo "created tag ${version}"
if [[ "${PUSH:-0}" == "1" ]]; then
  git push origin "$version"
  echo "pushed ${version}"
else
  echo "not pushed (set PUSH=1 to push: git push origin ${version})"
fi
