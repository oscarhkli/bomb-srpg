.DEFAULT_GOAL := test
.PHONY: fmt vet test test-race bench lint test-package-lint error-text-lint deps-lint shell-lint pre-push install-hooks coverage build-server run-server web-dev web-format web-typecheck web-test web-lint web-build web-e2e image-smoke web-coverage gen gen-check

fmt:
	go fmt ./...

vet: fmt
	go vet ./...

test: vet
	go test -cover -coverprofile=coverage.txt ./cmd/srpg-web/... ./cpu/... ./engine/... ./room/... ./server/...

test-race: vet
	go test -race ./cmd/srpg-web/... ./cpu/... ./engine/... ./room/... ./server/...

bench: vet
	go test -run '^$$' -bench=. -benchmem -count=3 ./cmd/srpg-web/... ./cpu/... ./engine/... ./room/... ./server/...

lint: test-package-lint error-text-lint deps-lint
	golangci-lint run ./cmd/... ./cpu/... ./engine/... ./room/... ./server/...

test-package-lint:
	@if git grep --untracked -l '^package .*_test$$' -- '*.go'; then echo 'use package foo, not foo_test'; exit 1; fi

error-text-lint:
	@if git grep --untracked -nE '\.Error\(\) *(==|!=)|strings\.Contains\([^)]*\.Error\(\)' -- '*.go' ':!cpu/decisions.go' ':!cpu/decisions_test.go' ':!engine/game_test.go' ':!server/openapi_wire_test.go'; then echo 'match errors with errors.Is or errors.As, not their text'; exit 1; fi

deps-lint:
	@got=$$({ go mod edit -json | jq -r '[.Tool[]?.Path]|sort|.[]'; jq -r '.dependencies,.devDependencies|keys[]' web/package.json; }); \
	added=$$(printf '%s\n' "$$got" | grep -vxF -f deps.allow | tr '\n' ' '); \
	removed=$$(printf '%s\n' "$$got" | grep -vxF -f - deps.allow | tr '\n' ' '); \
	if [ -n "$$added$$removed" ]; then echo "tools and npm packages differ from deps.allow (added: $$added removed: $$removed): a new dependency needs the human's approval, stdlib first; edit deps.allow for a tool or npm package, or the .golangci.yml depguard modules list for a Go import"; exit 1; fi

shell-lint:
	shellcheck scripts/*.sh

pre-push: gen-check lint test web-lint web-test

install-hooks:
	printf '#!/bin/sh\nexec make pre-push\n' > $$(git rev-parse --git-path hooks)/pre-push
	chmod +x $$(git rev-parse --git-path hooks)/pre-push

coverage: test
	go tool cover -html=coverage.txt

build-server: vet
	go build -o bin/srpg-web ./cmd/srpg-web

run-server: build-server
	INSECURE_COOKIES=1 ./bin/srpg-web

web/node_modules: web/package-lock.json
	cd web && npm ci

web-dev: web/node_modules
	cd web && npm run dev

web-format: web/node_modules
	cd web && npm run format

web-typecheck: web/node_modules
	cd web && npm run typecheck

web-test: web/node_modules web-format web-typecheck
	cd web && npm run test:run

web-lint: web/node_modules
	cd web && npm run format:check && npm run lint

web-build: web/node_modules web-format web-typecheck
	cd web && npm run build

web-e2e: build-server web/node_modules
	cd web && npm run build:e2e && E2E_PORT=$$(node -e "const s=require('net').createServer().listen(0,()=>{console.log(s.address().port);s.close()})") $$(if [ "$$(uname)" = Linux ] && [ -z "$$DISPLAY" ]; then echo xvfb-run -a; fi) npm run e2e -- $(if $(E2E_BROWSER),--project $(E2E_BROWSER))

image-smoke:
	./scripts/image-smoke.sh

web-coverage: web/node_modules web-format web-typecheck
	cd web && npm run test:run -- --coverage

GEN_PATHS = server/api web/src/api/schema.gen.ts

gen: web/node_modules
	go generate ./server/api
	cd web && npm run gen

gen-check: gen
	git diff --exit-code HEAD -- $(GEN_PATHS)
	test -z "$$(git ls-files --others --exclude-standard -- $(GEN_PATHS))"