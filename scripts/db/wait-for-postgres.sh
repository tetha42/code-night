#!/usr/bin/env bash
set -euo pipefail
# Waits until the compose postgres service accepts connections.
# Usage: wait-for-postgres.sh [timeout-seconds]
timeout="${1:-60}"
compose_file="${COMPOSE_FILE:-deploy/compose/compose.yml}"
env_file="${ENV_FILE:-deploy/env/.env}"
db_user="${POSTGRES_USER:-kis_kalkani}"
db_name="${POSTGRES_DB:-kis_kalkani}"
deadline=$((SECONDS + timeout))
until docker compose -f "$compose_file" --env-file "$env_file" exec -T postgres \
  pg_isready -U "$db_user" -d "$db_name" >/dev/null 2>&1; do
  if (( SECONDS >= deadline )); then
    echo "postgres did not become ready within ${timeout}s" >&2
    exit 1
  fi
  sleep 1
done
echo "postgres is ready"
