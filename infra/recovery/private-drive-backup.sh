#!/usr/bin/env bash
# Run only on a trusted private host, never in public GitHub Actions.
set -euo pipefail
umask 077
if [[ -n "${CI:-}" || -n "${GITHUB_ACTIONS:-}" ]]; then
  echo 'Refusing CI: production backup requires a private operator host.' >&2; exit 1
fi
: "${ZERTAINITY_AGE_RECIPIENT:?Set the offline age public recipient}"
: "${ZERTAINITY_DRIVE_REMOTE:?Set rclone remote rooted in the private backup folder (e.g. zertainity-backups:)}"
[[ "$ZERTAINITY_AGE_RECIPIENT" =~ ^age1[0-9a-z]+$ ]]
[[ "$ZERTAINITY_DRIVE_REMOTE" =~ ^[a-zA-Z0-9_-]+:$ ]]
for tool in pg_dump age rclone sha256sum flock; do command -v "$tool" >/dev/null; done
state="${XDG_STATE_HOME:-$HOME/.local/state}/zertainity-backup"
mkdir -p -m 700 "$state"
exec 9>"$state/backup.lock"
flock -n 9 || { echo 'Backup already running' >&2; exit 1; }
tmp=$(mktemp -d "$state/.backup.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
name="zertainity-db-$(date -u +%Y%m%dT%H%M%SZ)-${tmp##*.}.dump.age"
# libpq service + restricted .pgpass; never put a connection string on the command line.
# The service must use direct/session pooling and sslmode=verify-full.
# No unencrypted dump is written to disk.
PGSSLMODE=verify-full pg_dump --dbname='service=zertainity_backup' --format=custom --no-password | age --recipient "$ZERTAINITY_AGE_RECIPIENT" --output "$tmp/$name"
test -s "$tmp/$name"
checksum=$(sha256sum "$tmp/$name" | cut -d ' ' -f 1)
rclone copyto --immutable "$tmp/$name" "$ZERTAINITY_DRIVE_REMOTE$name"
# Verify downloaded ciphertext bytes, not just a provider-reported hash.
remote_checksum=$(rclone cat "$ZERTAINITY_DRIVE_REMOTE$name" | sha256sum | cut -d ' ' -f 1)
[[ "$checksum" == "$remote_checksum" ]]
printf '%s %s\n' "$(date -u +%FT%TZ)" "$name" > "$state/last-success"
echo 'Encrypted database archive uploaded and ciphertext verified; restore verification is separate.'
