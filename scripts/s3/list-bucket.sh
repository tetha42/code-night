#!/usr/bin/env bash
set -euo pipefail
# Lists the objects in the local bucket through the MinIO client in the init container image.
compose_file="${COMPOSE_FILE:-deploy/compose/compose.yml}"
env_file="${ENV_FILE:-deploy/env/.env}"
endpoint="${S3_ENDPOINT_INTERNAL:-http://object-storage:9000}"
bucket="${S3_BUCKET:-kis-kalkani}"
docker compose -f "$compose_file" --env-file "$env_file" run --rm --no-deps --entrypoint /bin/sh \
  object-storage-init -c \
  "mc alias set local ${endpoint} \"\${MINIO_ROOT_USER:-minioadmin}\" \"\${MINIO_ROOT_PASSWORD:-minioadmin}\" >/dev/null && mc ls --recursive local/${bucket}"
