#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

docker info >/dev/null 2>&1 || { echo "docker daemon not running"; exit 2; }

tag="bomb-srpg-smoke:plain-$$"
name="bomb-srpg-smoke-plain-$$"
insecure_name="bomb-srpg-smoke-insecure-$$"

cleanup() {
	status=$?
	trap - EXIT
	docker rm -f "$name" "$insecure_name" >/dev/null 2>&1 || true
	docker rmi -f "$tag" >/dev/null 2>&1 || true
	exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

docker build -q -t "$tag" . >/dev/null

free_port() {
	node -e "const s=require('net').createServer().listen(0,()=>{console.log(s.address().port);s.close()})"
}

wait_healthy() {
	for _ in $(seq 20); do
		docker exec "$1" ./srpg-web healthcheck >/dev/null 2>&1 && break
		sleep 0.5
	done
	docker exec "$1" ./srpg-web healthcheck
}

match_body='{"gameCfg":{"vsCpu":true,"stagePreset":"Plain","p1Slots":[{"archetype":"King","role":"King"},{"archetype":"Fighter","role":"Normal"}],"p2Slots":[{"archetype":"Prologue","role":"Boss"}],"maxTurns":30,"allowResetTurn":true}}'

create_match_headers() {
	local room
	room=$(curl -fsS -X POST "http://127.0.0.1:$1/api/match-rooms" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
	[ -n "$room" ] || { echo "create room returned no id"; exit 1; }
	curl -si -X POST -H 'Content-Type: application/json' -d "$match_body" "http://127.0.0.1:$1/api/match-rooms/$room/match"
}

token_cookies() {
	printf '%s\n' "$1" | tr -d '\r' | grep -i '^set-cookie: team[12]-token='
}

port=$(free_port)
docker run -d --name "$name" -p "127.0.0.1:$port:8080" "$tag" >/dev/null
wait_healthy "$name"

user=$(docker inspect -f '{{.Config.User}}' "$tag")
[ "$user" = "nonroot:nonroot" ] || { echo "image user is '$user', want nonroot:nonroot"; exit 1; }

body=$(curl -fsS "http://127.0.0.1:$port/")
case $body in *"<script"*) ;; *) echo "GET / has no <script"; exit 1 ;; esac

cookies=$(token_cookies "$(create_match_headers "$port")")
[ "$(printf '%s\n' "$cookies" | wc -l)" -eq 2 ] || { echo "want 2 token cookies, got: $cookies"; exit 1; }
[ "$(printf '%s\n' "$cookies" | grep -ci '; secure')" -eq 2 ] || { echo "token cookies lack Secure by default: $cookies"; exit 1; }

insecure_port=$(free_port)
docker run -d --name "$insecure_name" -e INSECURE_COOKIES=1 -p "127.0.0.1:$insecure_port:8080" "$tag" >/dev/null
wait_healthy "$insecure_name"
cookies=$(token_cookies "$(create_match_headers "$insecure_port")")
[ "$(printf '%s\n' "$cookies" | wc -l)" -eq 2 ] || { echo "want 2 token cookies with INSECURE_COOKIES=1, got: $cookies"; exit 1; }
if printf '%s\n' "$cookies" | grep -qi '; secure'; then echo "token cookies carry Secure with INSECURE_COOKIES=1: $cookies"; exit 1; fi

echo smoke-ok
