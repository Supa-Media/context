#!/usr/bin/env bash
# The import and the updater against the real things a Mac has: the keychain,
# Electron, codesign. CI only, because it changes the default keychain.
set -euo pipefail
[ "${CI:-}" = "true" ] || { echo "This changes the default keychain; it only runs in CI." >&2; exit 1; }
root="$(cd "$(dirname "$0")/../../.." && pwd)"
name="@context/desktop"
CONTEXT_OLD_ELECTRON="$(cd "$root/apps/desktop" && node -p 'require("electron")' | tail -n 1)"
export CONTEXT_OLD_ELECTRON

cd "$root/apps/desktop-tauri"
cargo test -p context-update
cargo test -p context-migrate --test import
live="$(cargo test -p context-migrate --test live --no-run --message-format=json \
  | node -e '
    const lines = require("node:fs").readFileSync(0, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
    console.log(lines.findLast((line) => line.executable && line.target.name === "live").executable);')"

# The shipped apps share one Apple team, which is what lets the new one read the
# old one's keychain entry unasked. These two programs have no team, so each is
# named on the entry instead, or macOS would put up a prompt nobody can answer.
# Electron finds this entry, rather than making its own, only if it looks under
# this very name: that is the thing being checked.
keychain="$RUNNER_TEMP/context-login.keychain-db"
password="$(openssl rand -hex 16)"
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
# shellcheck disable=SC2046
security list-keychains -d user -s "$keychain" $(security list-keychains -d user | tr -d '"')
security default-keychain -d user -s "$keychain"
cdhash() { codesign -dvvv "$1" 2>&1 | sed -n 's/^CDHash=/cdhash:/p'; }
partitions="apple-tool:,apple:,unsigned:,$(cdhash "$CONTEXT_OLD_ELECTRON"),$(cdhash "$live")"
security add-generic-password -A -s "$name Safe Storage" -a "$name" -w "$(openssl rand -base64 16)" "$keychain"
security set-generic-password-partition-list -S "$partitions" -s "$name Safe Storage" -k "$password" "$keychain" >/dev/null

"$live" --nocapture &
pid=$!
( sleep 120; kill "$pid" 2>/dev/null && echo "::error::The move test did not finish; a keychain prompt is the likely reason." ) &
watchdog=$!
status=0
wait "$pid" || status=$?
kill "$watchdog" 2>/dev/null || true
exit "$status"
