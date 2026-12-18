#!/usr/bin/env bash
set -euo pipefail
# Drops and recreates the schema, then reseeds from data/seed via cmd/database-seed.
# Requires DATABASE_URL (default: local compose postgres published on 5432).
export DATABASE_URL="${DATABASE_URL:-postgres://kis_kalkani:kis_kalkani@127.0.0.1:5432/kis_kalkani?sslmode=disable}"
export SEED_DIR="${SEED_DIR:-$PWD/data/seed}"
cd backend
go run ./cmd/database-seed -reset
