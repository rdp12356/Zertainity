#!/usr/bin/env bash
# Starts only the local synthetic stack and requires every service to become healthy.
set -euo pipefail
compose=(docker compose -f docker-compose.yml -f docker-compose.pgbouncer.yml -f compose.loopback.yml)
"${compose[@]}" up -d
mapfile -t services < <("${compose[@]}" config --services)
(( ${#services[@]} > 0 ))
deadline=$((SECONDS + 180))
while (( SECONDS < deadline )); do
  ready=true
  for service in "${services[@]}"; do
    id=$("${compose[@]}" ps -aq "$service")
    if [[ -z "$id" || "$id" == *$'\n'* ]]; then ready=false; continue; fi
    state=$(docker inspect --format '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id")
    case "$state" in running\|healthy|running\|none) ;; *) ready=false;; esac
  done
  if [[ "$ready" == true ]]; then echo "Every service is running and configured health checks passed."; exit 0; fi
  sleep 5
done
echo "Stack did not become healthy within 180 seconds." >&2
exit 1
