#!/usr/bin/env bash
# Install the .deb this computer would download, start it against the live
# console, remove it, and start the AppImage.
#
#   bash packaging/smoke-linux.sh
#
# CI only: it installs a package. Needs xvfb.
set -euo pipefail
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
[ "${CI:-}" = "true" ] || { echo "This installs a package; it only runs in CI." >&2; exit 1; }
work="$(mktemp -d)"
# A runner's kernel refuses the sandbox WebKitGTK starts in.
export WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1 APPIMAGE_EXTRACT_AND_RUN=1

start() {
  timeout 150 xvfb-run -a "$1" --smoke-load --fake-signals "--user-data-dir=$work/$2"
  echo "$2 opened."
}

deb="$(ls "$out"/Context-linux-*.deb)"
package="$(dpkg-deb -f "$deb" Package)"
sudo apt-get install -y -qq "$deb" > /dev/null
start "$(dpkg -L "$package" | grep -E '^/usr/bin/[^/]+$' | grep -v machine)" deb
sudo apt-get remove -y -qq "$package" > /dev/null
image="$(ls "$out"/Context-linux-*.AppImage)"
chmod +x "$image"
start "$image" appimage
