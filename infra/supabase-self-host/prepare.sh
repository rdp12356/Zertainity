#!/usr/bin/env bash
# Prepare an isolated, synthetic-only Supabase stack. Never run against production data.
set -euo pipefail
umask 077
if [[ $# -ne 1 || -z "${1:-}" ]]; then
  echo "Usage: bash infra/supabase-self-host/prepare.sh /absolute/new/private-directory" >&2
  exit 2
fi
target=$1
[[ "$target" = /* && ! -e "$target" && ! -L "$target" ]] || {
  echo "Choose a new absolute directory outside the repository." >&2; exit 2;
}
repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
parent=$(cd "$(dirname "$target")" && pwd -P)
case "$parent/" in "$repo_root/"*) echo "Do not put secrets or upstream files inside the app repository." >&2; exit 2;; esac
for cmd in git openssl node docker python3; do command -v "$cmd" >/dev/null || { echo "$cmd is required" >&2; exit 1; }; done
docker compose version >/dev/null
# Exact reviewed upstream commit; do not silently follow master.
upstream=8b27d1be85eee42d35d96618bb1d1c060b667e9d
mkdir -m 700 -- "$target"
# Tracked upstream configuration files must be readable by unprivileged
# container users. The top-level host directory is still mode 0700.
(
  umask 022
  git init --quiet "$target/upstream"
  git -C "$target/upstream" remote add origin https://github.com/supabase/supabase.git
  git -C "$target/upstream" sparse-checkout set docker
  git -C "$target/upstream" fetch --quiet --depth=1 --filter=blob:none origin "$upstream"
  git -C "$target/upstream" checkout --quiet --detach FETCH_HEAD
)
[[ "$(git -C "$target/upstream" rev-parse HEAD)" = "$upstream" ]]
cp -a "$target/upstream/docker" "$target/stack"
cd "$target/stack"
cp .env.example .env
# The upstream key generators print credentials: suppress their output completely.
sh utils/generate-keys.sh --update-env >/dev/null 2>&1
sh utils/add-new-auth-keys.sh --update-env >/dev/null 2>&1
rm -f .env.old
chmod 600 .env
# Keep every published endpoint local-only. Requires Compose 2.24.4+.
cp "$repo_root/infra/supabase-self-host/compose.loopback.yml" .
printf '%s\n' "$upstream" > .zertainity-upstream-commit
# This stack uses the stock legacy anon key for smoke tests. No production credentials.
# Validate effective exposed ports without printing the resolved configuration (which has secrets).
docker compose -f docker-compose.yml -f docker-compose.pgbouncer.yml -f compose.loopback.yml config --format json |
  python3 "$repo_root/infra/supabase-self-host/check-ports.py"
echo "Isolated stack prepared. No containers started; no production data copied."
echo "Path: $target/stack"
