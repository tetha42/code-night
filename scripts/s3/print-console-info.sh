#!/usr/bin/env bash
set -euo pipefail
# Prints how to reach the local S3 API and the MinIO web console.
api_port="${S3_API_PORT:-9000}"
console_port="${S3_CONSOLE_PORT:-9001}"
cat <<INFO
S3 API:      http://127.0.0.1:${api_port}
Console:     http://127.0.0.1:${console_port}
Bucket:      ${S3_BUCKET:-kis-kalkani}
Credentials: see S3_ACCESS_KEY / S3_SECRET_KEY in deploy/env/.env
INFO
