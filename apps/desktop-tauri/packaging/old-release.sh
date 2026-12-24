#!/usr/bin/env bash
# Run the last Electron release on this CI Mac and say what it leaves behind.
#
#   bash packaging/old-release.sh 0.2.4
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
entries="$(security dump-keychain 2>/dev/null | grep -E '"(svce|acct)"<blob>="@context/desktop' || true)"
echo "In the keychain:"
echo "${entries:-nothing}"
expected="$support/@context/desktop"
# A smoke test can exit while the file is still under its temporary name.
[ -n "$(find "$expected" -maxdepth 1 -name 'outbox.json*' 2> /dev/null)" ] || { echo "::error::v$version did not use $expected"; exit 1; }
# The names crates/migrate/src/safe_storage.rs asks for.
for name in '"svce"<blob>="@context/desktop Safe Storage"' '"acct"<blob>="@context/desktop Key"'; do
  grep -qF "$name" <<<"$entries" || { echo "::error::v$version made no keychain entry with $name"; exit 1; }
done
echo "v$version keeps its files and its key where crates/migrate looks."
