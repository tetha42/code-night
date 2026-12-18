# syntax=docker/dockerfile:1.7
# core-api image. Build context: repository root.
#   docker build -f backend/build/docker/core-api.Dockerfile -t core-api .
ARG GO_VERSION=1.26
ARG ALPINE_VERSION=3.22

FROM --platform=$BUILDPLATFORM golang:${GO_VERSION}-alpine AS builder
WORKDIR /src/backend
ENV CGO_ENABLED=0 GOFLAGS=-mod=readonly
COPY backend/go.mod backend/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY backend/ ./
ARG TARGETOS
ARG TARGETARCH
ARG VERSION=dev
ARG COMMIT=unknown
ARG BUILD_DATE=unknown
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    set -eu; mkdir -p /out; \
    LDFLAGS="-s -w -X github.com/tetha42/code-night/backend/internal/buildinfo.Version=${VERSION} -X github.com/tetha42/code-night/backend/internal/buildinfo.Commit=${COMMIT} -X github.com/tetha42/code-night/backend/internal/buildinfo.Date=${BUILD_DATE}"; \
    for cmd in core-api-server database-seed road-closure-import seed-data-audit object-store-sync; do \
      GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags "${LDFLAGS}" -o "/out/${cmd}" "./cmd/${cmd}"; \
    done

FROM alpine:${ALPINE_VERSION} AS runtime
ARG VERSION=dev
ARG COMMIT=unknown
ARG BUILD_DATE=unknown
LABEL org.opencontainers.image.title="core-api" \
      org.opencontainers.image.description="Kış Kalkanı core-api" \
      org.opencontainers.image.source="https://github.com/tetha42/code-night" \
      org.opencontainers.image.licenses="see LICENSE" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${COMMIT}" \
      org.opencontainers.image.created="${BUILD_DATE}"
# hadolint ignore=DL3018
RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -g 10001 -S app && adduser -u 10001 -S -G app -H -h /app app \
    && mkdir -p /app/bin /app/data
COPY --from=builder /out/ /app/bin/
COPY data/seed/ /app/data/seed/
COPY frontend/public/geo/ /app/data/geo/
ENV SEED_DIR=/app/data/seed
USER 10001:10001
WORKDIR /app
ENV PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD ["/app/bin/core-api-server", "-healthcheck"]
ENTRYPOINT ["/app/bin/core-api-server"]
