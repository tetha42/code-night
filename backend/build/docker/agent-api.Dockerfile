# syntax=docker/dockerfile:1.7
# agent-api image. Build context: repository root.
#   docker build -f backend/build/docker/agent-api.Dockerfile -t agent-api .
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
ARG COMMANDS="agent-api-server"
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    set -eu; mkdir -p /out; \
    LDFLAGS="-s -w -X github.com/tetha42/code-night/backend/internal/buildinfo.Version=${VERSION} -X github.com/tetha42/code-night/backend/internal/buildinfo.Commit=${COMMIT} -X github.com/tetha42/code-night/backend/internal/buildinfo.Date=${BUILD_DATE}"; \
    for cmd in ${COMMANDS}; do \
      GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build -trimpath -ldflags "${LDFLAGS}" -o "/out/${cmd}" "./cmd/${cmd}"; \
    done

FROM alpine:${ALPINE_VERSION} AS runtime
ARG VERSION=dev
ARG COMMIT=unknown
ARG BUILD_DATE=unknown
ARG COMMANDS="agent-api-server"
LABEL org.opencontainers.image.title="agent-api" \
      org.opencontainers.image.description="Kış Kalkanı agent-api" \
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
RUN mkdir -p /data && chown 10001:10001 /data
ENV AGENT_DATA_DIR=/data
USER 10001:10001
WORKDIR /app
ENV PORT=3100
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD ["/app/bin/agent-api-server", "-healthcheck"]
ENTRYPOINT ["/app/bin/agent-api-server"]
