# Kış Kalkanı monorepo — run `make help`.
SHELL := /bin/bash
.DEFAULT_GOAL := help

REGISTRY      ?= ghcr.io/tetha42/code-night
VERSION       ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
COMMIT        ?= $(shell git rev-parse --short HEAD 2>/dev/null || echo unknown)
BUILD_DATE    ?= $(shell date -u +%Y-%m-%dT%H:%M:%SZ)
COVER_MIN     ?= 65
FUZZTIME      ?= 10s
BASE_URL      ?= http://127.0.0.1:3000
AGENT_URL     ?= http://127.0.0.1:3100
SERVICE_KEY   ?= kis-kalkani-gelistirme-anahtari
PUSH          ?= 0

COMPOSE_FILE  := deploy/compose/compose.yml
ENV_FILE      := deploy/env/.env
ENV_EXAMPLE   := deploy/env/example.env
COMPOSE       := docker compose -f $(COMPOSE_FILE) --env-file $(ENV_FILE)
LOCAL_DB_URL  ?= postgres://kis_kalkani:kis_kalkani@127.0.0.1:5432/kis_kalkani?sslmode=disable
export COMPOSE_FILE ENV_FILE COVER_MIN FUZZTIME

.PHONY: help setup fmt lint test backend-test frontend-test test-race test-cover fuzz bench build run \
        up down restart logs ps clean-volumes images db-up db-seed db-reset db-psql \
        s3-up s3-seed s3-ls s3-console contract-test e2e ci release-tag version clean \
        env-file check-layout check-line-limits

help: ## Show this help
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST) | sort

setup: ## Check toolchain and prepare local env file
	@bash scripts/dev/check-toolchain.sh
	@$(MAKE) --no-print-directory env-file

env-file:
	@if [ ! -f $(ENV_FILE) ]; then cp $(ENV_EXAMPLE) $(ENV_FILE); echo "created $(ENV_FILE) from example.env"; fi

fmt: ## Format Go and JS sources
	@$(MAKE) -C backend fmt
	@$(MAKE) -C frontend fmt

lint: check-layout check-line-limits ## Lint everything (gofmt, vet, staticcheck, govulncheck, golangci-lint, layout)
	@bash scripts/ci/run-go-lint.sh
	@$(MAKE) -C frontend lint

check-layout: ## Fail if the repo root has unexpected files
	@bash scripts/ci/check-root-layout.sh

check-line-limits: ## Enforce source file line limits (<=400, warn <250)
	@bash scripts/ci/check-file-line-limits.sh

test: backend-test frontend-test ## Run all unit tests

backend-test: ## Go unit tests
	@$(MAKE) -C backend test

frontend-test: ## Frontend (node --test) unit tests
	@$(MAKE) -C frontend test

test-race: ## Go tests with the race detector
	@$(MAKE) -C backend test-race

test-cover: ## Go tests; fail when coverage < COVER_MIN
	@bash scripts/ci/enforce-coverage.sh

fuzz: ## Fuzz every Fuzz* target for FUZZTIME each
	@bash scripts/ci/run-fuzz-targets.sh

bench: ## Go benchmarks
	@$(MAKE) -C backend bench

build: ## Build Go binaries into backend/bin/
	@$(MAKE) -C backend build VERSION=$(VERSION) COMMIT=$(COMMIT) BUILD_DATE=$(BUILD_DATE)

run: db-seed ## Run core-api locally against local postgres
	@DATABASE_URL='$(LOCAL_DB_URL)' SEED_DIR=$(CURDIR)/data/seed WEB_ROOT=$(CURDIR)/frontend/public \
	  SERVICE_KEY=$(SERVICE_KEY) $(MAKE) -C backend run

up: env-file ## Start the full stack (docker compose)
	@$(COMPOSE) up -d --build --wait

down: env-file ## Stop the stack
	@$(COMPOSE) down --remove-orphans

restart: down up ## Restart the stack

logs: env-file ## Follow stack logs
	@$(COMPOSE) logs -f --tail=100

ps: env-file ## Show stack containers
	@$(COMPOSE) ps

clean-volumes: env-file ## Stop the stack and delete its volumes (data loss)
	@$(COMPOSE) down -v --remove-orphans

images: ## Build the 3 docker images (core-api, agent-api, web)
	@for name in core-api agent-api; do \
	  docker build -f backend/build/docker/$$name.Dockerfile \
	    --build-arg VERSION=$(VERSION) --build-arg COMMIT=$(COMMIT) --build-arg BUILD_DATE=$(BUILD_DATE) \
	    -t $(REGISTRY)/$$name:$(VERSION) -t $(REGISTRY)/$$name:latest . || exit 1; \
	done
	@docker build -f frontend/build/docker/web.Dockerfile \
	  --build-arg VERSION=$(VERSION) --build-arg COMMIT=$(COMMIT) --build-arg BUILD_DATE=$(BUILD_DATE) \
	  -t $(REGISTRY)/web:$(VERSION) -t $(REGISTRY)/web:latest .

db-up: env-file ## Start only postgres and wait until ready
	@$(COMPOSE) up -d --wait postgres
	@bash scripts/db/wait-for-postgres.sh

db-seed: db-up ## Migrate and seed (only when empty)
	@DATABASE_URL='$(LOCAL_DB_URL)' SEED_DIR=$(CURDIR)/data/seed $(MAKE) -C backend db-seed

db-reset: db-up ## Drop schema and reseed
	@DATABASE_URL='$(LOCAL_DB_URL)' bash scripts/db/reset-database.sh

db-psql: ## Open psql in the postgres container
	@bash scripts/db/open-psql.sh

s3-up: env-file ## Start local S3 simulation (MinIO + bucket init)
	@bash scripts/s3/start-local-s3.sh

s3-seed: s3-up ## Upload seed data and geo files to the local bucket
	@$(MAKE) -C backend s3-seed

s3-ls: ## List objects in the local bucket
	@bash scripts/s3/list-bucket.sh

s3-console: ## Print local S3 API/console URLs
	@bash scripts/s3/print-console-info.sh

contract-test: ## Black-box contract tests against BASE_URL
	@$(MAKE) -C backend contract-test BASE_URL=$(BASE_URL) AGENT_URL=$(AGENT_URL) SERVICE_KEY=$(SERVICE_KEY)

e2e: env-file ## up --wait -> contract-test -> always down
	@$(COMPOSE) up -d --build --wait; rc=$$?; \
	if [ $$rc -eq 0 ]; then $(MAKE) --no-print-directory contract-test; rc=$$?; fi; \
	if [ $$rc -ne 0 ]; then $(COMPOSE) logs --tail=200 || true; fi; \
	$(COMPOSE) down -v --remove-orphans; \
	exit $$rc

ci: lint test-race test-cover frontend-test images e2e ## Full CI pipeline locally

release-tag: ## Create release tag: make release-tag VERSION=vX.Y.Z [PUSH=1]
	@VERSION='$(VERSION)' bash -c '[[ "$$VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$$ ]]' \
	  || { echo "usage: make release-tag VERSION=vX.Y.Z"; exit 1; }
	@[ -z "$$(git status --porcelain)" ] || { echo "working tree not clean"; exit 1; }
	@$(MAKE) --no-print-directory ci
	@VERSION='$(VERSION)' PUSH=$(PUSH) bash scripts/release/create-release-tag.sh

version: ## Print version/commit/date used for builds
	@echo "version=$(VERSION) commit=$(COMMIT) date=$(BUILD_DATE)"

clean: ## Remove build artifacts and coverage files
	@$(MAKE) -C backend clean
	@$(MAKE) -C frontend clean
