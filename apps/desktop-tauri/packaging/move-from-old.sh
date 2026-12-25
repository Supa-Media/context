#!/usr/bin/env bash
# Put the signed new app where the last Electron release was, as its updater
# would, and check that macOS and the person's things both accept it.
#
#   bash packaging/move-from-old.sh 0.2.4 "out/Context.app" [update]
#
# With `update` the old release puts it there itself, with its own updater, from
# a feed on this Mac. Only the address it reads is changed.
#
# Needs both apps really signed by Apple's certificate, so only the signing
# workflow can run it. Two questions no other test can answer: does the new app
# meet the rule the installed one checks an update against, and does macOS hand
# it the old app's keychain entry without asking.
set -euo pipefail
version="$1" new="$2" how="${3:-replace}"
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
# shellcheck source=update-lib.sh
source "$(dirname "$0")/update-lib.sh"
[ "${CI:-}" = "true" ] || { echo "This replaces /Applications/Context.app; it only runs in CI." >&2; exit 1; }
work="$(mktemp -d)"
installed="/Applications/Context.app"
old="$HOME/Library/Application Support/@context/desktop"
moved="$HOME/Library/Application Support/lc.context.desktop"
[ ! -e "$installed" ] || { echo "::error::There is already a $installed."; exit 1; }

curl -fsSL -o "$work/old.dmg" "https://github.com/Supa-Media/context/releases/download/v$version/Context-mac-arm64.dmg"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$work/mnt" "$work/old.dmg"
ditto "$work/mnt/Context.app" "$installed"
hdiutil detach -quiet "$work/mnt"
"$installed/Contents/MacOS/Context" --smoke > /dev/null 2>&1

# Never shown: it names the team.
rule="$(codesign -d -r- "$installed" 2> /dev/null | sed -n 's/^#* *designated => //p')"
[ -n "$rule" ]
quietly codesign --verify --deep --strict "-R=$rule" "$new"
echo "v$version would accept the new app as its update."
# The way back: an Electron release, offered to the new app as its update.
rule="$(codesign -d -r- "$new" 2> /dev/null | sed -n 's/^#* *designated => //p')"
[ -n "$rule" ]
quietly codesign --verify --deep --strict "-R=$rule" "$installed"
echo "The new app would accept v$version's signature as its update."

if [ "$how" = update ]; then
  electron="$work/electron/Context.app"
  mkdir "$work/electron"
  ditto "$installed" "$electron"
  read_our_feed
  serve_feed
  update_to "$new"
  quietly spctl --assess --type execute "$installed"
fi

echo '{"version":1,"blocklist":["a made-up app"]}' > "$old/settings.json"
echo '{"version":1,"entries":[{"id":"made-up:notes","body":{}}]}' > "$old/outbox.json"
# Encrypted with some other key. Being unreadable is the right answer, and it is
# only given after the keychain has handed over the old app's.
printf 'v10................' > "$old/connection.enc"
if [ "$how" = replace ]; then
  rm -rf "$installed"
  ditto "$new" "$installed"
fi
"$installed/Contents/MacOS/Context" > "$work/said" 2>&1 &
pid=$!
for _ in $(seq 60); do
  [ ! -s "$moved/import.json" ] || break
  sleep 1
done
sleep 5
kill "$pid" 2> /dev/null || true
wait "$pid" || true
redact < "$work/said"
[ -s "$moved/import.json" ] || { echo "::error::The new app never finished importing. macOS is probably asking for the keychain password."; exit 1; }
grep -q "a made-up app" "$moved/settings.json"
grep -q "made-up:notes" "$moved/outbox.json"
grep -q "connection.enc could not be read" "$work/said" || { echo "::error::The old app's key did not come out of the keychain."; exit 1; }
echo "The new app took the settings, the unsent meeting and the old key, and nothing asked for a password."
