#!/usr/bin/env bash
# Run the last Electron release on this CI Mac and say what it leaves behind.
#
#   bash packaging/old-release.sh 0.1.79
#
# `crates/migrate` has to look in the folder and the keychain entry that app
# really used. Both are named by Electron from what electron-builder put in the
# package, which is not something to work out by reading.
set -euo pipefail
version="$1"
work="$(mktemp -d)"
support="$HOME/Library/Application Support"
curl -fsSL -o "$work/old.dmg" "https://github.com/Supa-Media/context/releases/download/v$version/Context-mac-arm64.dmg"
hdiutil attach -nobrowse -readonly -mountpoint "$work/mnt" "$work/old.dmg" >/dev/null
ditto "$work/mnt/Context.app" "$work/Context.app"
hdiutil detach "$work/mnt" >/dev/null
ls "$support" | sort > "$work/before"
"$work/Context.app/Contents/MacOS/Context" --smoke | sed -E 's/^(\[smoke\] \{).*/\1…}/' || echo "the old app exited $?"
echo "New in Application Support:"
ls "$support" | sort | comm -13 "$work/before" - | while read -r name; do
  (cd "$support" && find "$name" -maxdepth 2)
done
echo "Keychain entries with 'Safe Storage':"
security dump-keychain 2>/dev/null | grep -E '"(svce|acct)".*(Safe Storage|[Cc]ontext)' || echo "none"
expected="$support/@context/desktop"
[ -f "$expected/outbox.json" ] || { echo "::error::v$version did not use $expected"; exit 1; }
echo "v$version keeps its files in the folder crates/migrate looks in."
