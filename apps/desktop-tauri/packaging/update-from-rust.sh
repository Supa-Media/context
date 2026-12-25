#!/usr/bin/env bash
# An installed Rust release, untouched, takes a signed one nobody has published.
#
#   bash packaging/update-from-rust.sh 0.2.20 <folder of the signing run's files>
#
# The app reads one fixed address and lets no setting change it, so this Mac is
# told that GitHub is itself, and answers with the new files. CI only: it
# replaces /Applications/Context.app and edits /etc/hosts.
set -euo pipefail
from="$1" files="$(cd "$2" && pwd)"
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
[ "${CI:-}" = "true" ] || { echo "This changes the whole Mac; it only runs in CI." >&2; exit 1; }
installed="/Applications/Context.app"
[ ! -e "$installed" ] || { echo "::error::There is already a $installed."; exit 1; }
work="$(mktemp -d)"
folder="$HOME/Library/Application Support/lc.context.desktop/update"
version_of() { plutil -extract CFBundleShortVersionString raw -o - "$1/Contents/Info.plist" 2> /dev/null || echo none; }
case "$(uname -m)" in arm64) dmg=Context-mac-arm64.dmg ;; *) dmg=Context-mac-x64.dmg ;; esac

curl -fsSL -o "$work/old.dmg" "https://github.com/Supa-Media/context/releases/download/v$from/$dmg"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$work/mnt" "$work/old.dmg"
ditto "$work/mnt/Context.app" "$installed"
hdiutil detach -quiet "$work/mnt"
[ "$(version_of "$installed")" = "$from" ] || { echo "::error::Installed $(version_of "$installed"), not $from."; exit 1; }

version="$(basename "$files"/*-arm64-mac.zip)"
version="${version#Context-}"
version="${version%-arm64-mac.zip}"
releases="$work/site/Supa-Media/context/releases"
mkdir -p "$releases/latest/download" "$releases/download/v$version"
cp "$files"/Context-"$version"*-mac.zip "$releases/download/v$version"
node "$tauri_folder/packaging/write-feed.mjs" "$version" "$releases/download/v$version" > /dev/null
cp "$releases/download/v$version/latest-mac.yml" "$releases/latest/download"

printf '[req]\ndistinguished_name=n\nx509_extensions=e\nprompt=no\n[n]\nCN=github.com\n[e]\nsubjectAltName=DNS:github.com\nbasicConstraints=critical,CA:TRUE\n' > "$work/openssl.cnf"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -config "$work/openssl.cnf" -keyout "$work/key.pem" -out "$work/cert.pem" 2> /dev/null
cat > "$work/serve.py" <<'P'
import functools, http.server, ssl, sys
site, cert, key = sys.argv[1:]
server = http.server.ThreadingHTTPServer(("127.0.0.1", 443), functools.partial(http.server.SimpleHTTPRequestHandler, directory=site))
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(cert, key)
server.socket = context.wrap_socket(server.socket, server_side=True)
server.serve_forever()
P
sudo python3 "$work/serve.py" "$work/site" "$work/cert.pem" "$work/key.pem" > "$work/requests" 2>&1 &
echo "127.0.0.1 github.com" | sudo tee -a /etc/hosts > /dev/null
trap 'sudo pkill -f "$work/serve.py" || true; sudo sed -i "" "/^127.0.0.1 github.com$/d" /etc/hosts' EXIT
sleep 2
CURL_CA_BUNDLE="$work/cert.pem" curl -fsS "https://github.com/Supa-Media/context/releases/latest/download/latest-mac.yml" | grep -qx "version: $version"

CURL_CA_BUNDLE="$work/cert.pem" "$installed/Contents/MacOS/Context" > "$work/said" 2>&1 &
pid=$!
# It first looks a minute after it opens, and removes the zip once the app in it is checked.
ready() { [ -n "$(find "$folder" -maxdepth 3 -name Context.app -print -quit 2> /dev/null)" ] && [ ! -e "$folder/update.zip" ]; }
for _ in $(seq 150); do
  ! ready || break
  sleep 1
done
fail() {
  redact < "$work/said"
  cat "$work/requests"
  find "$folder" -maxdepth 3 | head
  echo "::error::$1"
  exit 1
}
ready || fail "$from did not take $version."
sleep 3
# As a person quits it. A signal would skip what the app does on its way out.
swift -e 'import AppKit; NSRunningApplication.runningApplications(withBundleIdentifier: "lc.context.desktop").forEach { $0.terminate() }'
for _ in $(seq 60); do
  kill -0 "$pid" 2> /dev/null || break
  sleep 1
done
! kill -0 "$pid" 2> /dev/null || fail "$from did not quit."
[ "$(version_of "$installed")" = "$version" ] || fail "Quitting left $(version_of "$installed") in place."
quietly codesign --verify --deep --strict "$installed"
quietly spctl --assess --type execute "$installed"
"$installed/Contents/MacOS/Context" --smoke 2>&1 | redact | grep -F "[smoke]"
echo "The Rust app $from updated itself to $version."
