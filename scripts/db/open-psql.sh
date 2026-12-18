#!/usr/bin/env bash
set -euo pipefail
# Opens an interactive psql session inside the compose postgres container.
compose_file="${COMPOSE_FILE:-deploy/compose/compose.yml}"
env_file="${ENV_FILE:-deploy/env/.env}"
db_user="${POSTGRES_USER:-kis_kalkani}"
db_name="${POSTGRES_DB:-kis_kalkani}"
exec docker compose -f "$compose_file" --env-file "$env_file" exec postgres \
  psql -U "$db_user" -d "$db_name" "$@"
