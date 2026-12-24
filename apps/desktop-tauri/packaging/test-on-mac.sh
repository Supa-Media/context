#!/usr/bin/env bash
# The import and the updater against the real things a Mac has: the keychain,
# Electron, codesign. CI only, because it writes a keychain entry under the name
# the shipped app uses.
set -euo pipefail
[ "${CI:-}" = "true" ] || { echo "This writes to the login keychain; it only runs in CI." >&2; exit 1; }
root="$(cd "$(dirname "$0")/../../.." && pwd)"
name="@context/desktop"
# Readable by any program (-A), or the test would wait for a password prompt
# nobody can answer. Electron finds this entry instead of making its own only if
# it looks under this very name, which is the thing being checked.
security delete-generic-password -s "$name Safe Storage" >/dev/null 2>&1 || true
security add-generic-password -A -s "$name Safe Storage" -a "$name" -w "$(openssl rand -base64 16)"
CONTEXT_OLD_ELECTRON="$(cd "$root/apps/desktop" && node -p 'require("electron")' | tail -n 1)"
export CONTEXT_OLD_ELECTRON
cd "$root/apps/desktop-tauri"
cargo test -p context-migrate -p context-update
