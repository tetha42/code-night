# Backend (Go) module targets. Run from repo root via `make`, or directly here.
SHELL := /bin/bash
.DEFAULT_GOAL := help

VERSION     ?= dev
COMMIT      ?= unknown
BUILD_DATE  ?= unknown
BASE_URL    ?= http://127.0.0.1:3000
AGENT_URL   ?= http://127.0.0.1:3100
SERVICE_KEY ?= kis-kalkani-gelistirme-anahtari
BIN_DIR     := bin
PKG         := github.com/tetha42/code-night/backend/internal/buildinfo
LDFLAGS     := -s -w -X $(PKG).Version=$(VERSION) -X $(PKG).Commit=$(COMMIT) -X $(PKG).Date=$(BUILD_DATE)
COMMANDS    := $(notdir $(wildcard cmd/*))

.PHONY: help fmt vet test test-race bench build run db-seed s3-seed contract-test clean

help: ## Show backend targets
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  %-16s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

fmt: ## gofmt -w
	gofmt -w .

vet: ## go vet
	go vet ./...

test: ## Unit tests
	go test ./...

test-race: ## Unit tests with race detector
	go test -race ./...

bench: ## Benchmarks
	go test -run '^$$' -bench . -benchmem ./...

build: ## Build all cmd/* binaries into bin/
	@mkdir -p $(BIN_DIR)
	@for cmd in $(COMMANDS); do \
	  echo "build $$cmd"; \
	  CGO_ENABLED=0 go build -trimpath -ldflags '$(LDFLAGS)' -o $(BIN_DIR)/$$cmd ./cmd/$$cmd || exit 1; \
	done

run: ## Run core-api-server (needs DATABASE_URL)
	go run ./cmd/core-api-server

db-seed: ## Migrate and seed the database if empty
	go run ./cmd/database-seed -if-empty

s3-seed: ## Upload seed and geo files to the object store
	go run ./cmd/object-store-sync

contract-test: ## Contract tests against BASE_URL
	BASE_URL=$(BASE_URL) AGENT_URL=$(AGENT_URL) SERVICE_KEY=$(SERVICE_KEY) \
	  go test -count=1 -tags contract ./test/contract/...

clean: ## Remove binaries and coverage output
	$(RM) -r $(BIN_DIR) coverage.out coverage.html
