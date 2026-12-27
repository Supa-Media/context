# Letting an installed Electron app update itself, on a CI Mac. Source it after
# `lib.sh`, and set `work`, `installed` and `electron` first.
# shellcheck shell=bash disable=SC2154
# Squirrel leaves the swap to a helper that outlives the app, with its own log.
shipit="$HOME/Library/Caches/lc.context.desktop.ShipIt"
version_of() { plutil -extract CFBundleShortVersionString raw -o - "$1/Contents/Info.plist" 2> /dev/null || echo none; }
running() { pgrep -fl "^$installed/" || true; }

read_our_feed() {
  printf 'provider: generic\nurl: http://127.0.0.1:8123/\nupdaterCacheDirName: context-rehearsal\n' \
    > "$electron/Contents/Resources/app-update.yml"
}

serve_feed() {
  mkdir "$work/feed"
  python3 -m http.server 8123 --bind 127.0.0.1 --directory "$work/feed" > "$work/requests" 2>&1 &
  server=$!
  trap 'kill $server 2> /dev/null || true' EXIT
}

report() {
  echo "The Electron app said:"
  grep -F "[update]" "$work/said" || true
  echo "The helper said:"
  cat "$shipit"/ShipIt_std*.log 2> /dev/null | redact || true
  plutil -p "$shipit/ShipItState.plist" 2> /dev/null | redact || true
  echo "What is installed ($(version_of "$installed")):"
  find "$installed" -maxdepth 3 2>&1 | head -30
  echo "Still running:"
  running
  find "$HOME/Library/Logs/DiagnosticReports" /Library/Logs/DiagnosticReports -name 'ShipIt*' 2> /dev/null || true
}

# Install the Electron app, offer it `$1`, quit it, and see `$1` in its place.
update_to() {
  local new="$1" version
  version="$(version_of "$new")"
  rm -rf "$installed" "$shipit" "$HOME/Library/Caches/context-rehearsal" "$work"/feed/*
  ditto "$electron" "$installed"
  # Only one of the two is real. A Mac asks for its own processor's.
  ditto -c -k --sequesterRsrc --keepParent "$new" "$work/feed/Context-$version-arm64-mac.zip"
  cp "$work/feed/Context-$version-arm64-mac.zip" "$work/feed/Context-$version-mac.zip"
  node "$tauri_folder/packaging/write-feed.mjs" "$version" "$work/feed" > /dev/null

  take_update "$version"
}

# Open the installed Electron app, quit it once it has found `$1`, and see that
# in its place.
take_update() {
  local version="$1" app_pid
  "$installed/Contents/MacOS/Context" > "$work/said" 2>&1 &
  app_pid=$!
  # It first looks a minute after it opens.
  for _ in $(seq 150); do
    ! grep -q "ready to install" "$work/said" || break
    sleep 1
  done
  grep -q "ready to install" "$work/said" || { report; echo "::error::The Electron app did not take $version."; return 1; }
  sleep 20 # Squirrel fetches and unpacks its own copy after that line
  kill -TERM "$app_pid"
  wait "$app_pid" || true
  # The helper gives up when any part of the app is still open.
  for _ in $(seq 30); do
    [ -n "$(running)" ] || break
    sleep 1
  done
  for _ in $(seq 120); do
    [ "$(version_of "$installed")" != "$version" ] || break
    sleep 1
  done
  if [ "$(version_of "$installed")" != "$version" ] || ! quietly codesign --verify --deep --strict "$installed"; then
    report
    echo "::error::Quitting did not put $version in place."
    return 1
  fi
  echo "The Electron app updated itself to $version."
}
