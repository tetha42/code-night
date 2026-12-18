# syntax=docker/dockerfile:1.7
# web image: static PWA + reverse proxy to core-api. Build context: repository root.
#   docker build -f frontend/build/docker/web.Dockerfile -t web .
ARG NGINX_VERSION=1.29

FROM nginxinc/nginx-unprivileged:${NGINX_VERSION}-alpine AS runtime
ARG VERSION=dev
ARG COMMIT=unknown
ARG BUILD_DATE=unknown
LABEL org.opencontainers.image.title="web" \
      org.opencontainers.image.description="Kış Kalkanı web (PWA + nginx)" \
      org.opencontainers.image.source="https://github.com/tetha42/code-night" \
      org.opencontainers.image.licenses="see LICENSE" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${COMMIT}" \
      org.opencontainers.image.created="${BUILD_DATE}"

# Template is rendered by the stock entrypoint (envsubst on defined vars only).
COPY --chown=101:101 frontend/build/docker/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --chown=101:101 frontend/build/docker/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --chown=101:101 frontend/public/ /usr/share/nginx/html/
COPY --chown=101:101 data/seed/ /usr/share/nginx/data/

ENV CORE_API_UPSTREAM=core-api:3000 \
    NGINX_ENTRYPOINT_QUIET_LOGS=1
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/nginx-health"]
