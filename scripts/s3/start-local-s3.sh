#!/usr/bin/env bash
set -euo pipefail
# Starts only the local S3 simulation (MinIO + bucket initialisation) and waits for it.
compose_file="${COMPOSE_FILE:-deploy/compose/compose.yml}"
env_file="${ENV_FILE:-deploy/env/.env}"
docker compose -f "$compose_file" --env-file "$env_file" up -d --wait object-storage
docker compose -f "$compose_file" --env-file "$env_file" up object-storage-init
