#!/usr/bin/env bash
# Synthetic command doubles only; no database, key, or Drive connection.
set -euo pipefail
base=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin" "$tmp/remote"
export MOCK_REMOTE="$tmp/remote" XDG_STATE_HOME="$tmp/state"
export ZERTAINITY_AGE_RECIPIENT=age1synthetic ZERTAINITY_DRIVE_REMOTE=synthetic:
export PATH="$tmp/bin:$PATH"
cat > "$tmp/bin/pg_dump" <<'MOCK'
#!/bin/bash
[[ "${MOCK_DUMP_FAIL:-0}" != 1 ]] || exit 3
printf 'synthetic dump only'
MOCK
cat > "$tmp/bin/age" <<'MOCK'
#!/bin/bash
set -e
while [[ "$1" != --output ]]; do shift; done
shift
{ printf 'synthetic ciphertext:'; cat; } > "$1"
MOCK
cat > "$tmp/bin/rclone" <<'MOCK'
#!/bin/bash
set -e
case "$1" in
 copyto) cp "$3" "$MOCK_REMOTE/${4#synthetic:}" ;;
 cat) cat "$MOCK_REMOTE/${2#synthetic:}"; [[ "${MOCK_CORRUPT:-0}" != 1 ]] || printf 'corrupt' ;;
 *) exit 2 ;;
esac
MOCK
chmod +x "$tmp/bin/"*
if CI=true bash "$base/private-drive-backup.sh"; then exit 1; fi
if env -u CI -u GITHUB_ACTIONS MOCK_DUMP_FAIL=1 bash "$base/private-drive-backup.sh"; then exit 1; fi
test -z "$(ls -A "$MOCK_REMOTE")"
if env -u CI -u GITHUB_ACTIONS MOCK_CORRUPT=1 bash "$base/private-drive-backup.sh"; then exit 1; fi
test ! -f "$XDG_STATE_HOME/zertainity-backup/last-success"
env -u CI -u GITHUB_ACTIONS bash "$base/private-drive-backup.sh"
test -s "$XDG_STATE_HOME/zertainity-backup/last-success"
echo 'PASS: rejects CI, failed dump and mismatched ciphertext; records verified upload'
