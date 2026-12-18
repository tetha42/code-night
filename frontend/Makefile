# Frontend module targets (vanilla JS, no build step; web root = public/).
SHELL := /bin/bash
.DEFAULT_GOAL := help

.PHONY: help precache test lint fmt serve clean

help: ## Show frontend targets
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  %-16s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

precache: ## Regenerate the PWA precache manifest
	node scripts/generate-precache-manifest.mjs

test: ## Check precache manifest, then node --test unit tests
	@node scripts/generate-precache-manifest.mjs --check
	@if ls test/*.test.js >/dev/null 2>&1; then node --test test/*.test.js; else echo "no frontend tests yet"; fi

lint: ## Syntax-check every JS file
	@find public test -name '*.js' -not -path '*/node_modules/*' 2>/dev/null | while read -r f; do \
	  node --check "$$f" || exit 1; done; echo "js syntax ok"

fmt: ## No formatter configured (zero-dependency frontend)
	@echo "frontend: nothing to format"

serve: ## Serve public/ on :8080 (static only)
	python3 -m http.server 8080 --directory public

clean: ## Remove coverage output
	@$(RM) -r coverage
