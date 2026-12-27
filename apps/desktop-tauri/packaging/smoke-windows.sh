#!/usr/bin/env bash
# Install the app this computer would download, start it against the live
# console and against one that cannot be reached, take pictures, and remove it.
#
#   bash packaging/smoke-windows.sh
#
# CI only: it installs a program. For Git Bash.
set -euo pipefail
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
[ "${CI:-}" = "true" ] || { echo "This installs a program; it only runs in CI." >&2; exit 1; }
# Git Bash otherwise takes `/S` for a path.
export MSYS2_ARG_CONV_EXCL='*'
work="$(mktemp -d)"
pictures="$out/pictures"
mkdir -p "$pictures"
home="$(cygpath -u "$LOCALAPPDATA")/Context"
app="$home/Context.exe"

folder() { mkdir -p "$work/$1"; cygpath -w "$work/$1"; }
start() { timeout 150 "$app" --fake-signals "--user-data-dir=$(folder "$1")" "${@:2}"; }

# What somebody would see after half a minute.
photograph() {
  local name="$1" pid
  start "$name" > "$work/$name.log" 2>&1 &
  pid=$!
  sleep 30
  powershell -NoProfile -Command "
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    \$at = [System.Windows.Forms.SystemInformation]::VirtualScreen
    \$to = New-Object System.Drawing.Bitmap \$at.Width, \$at.Height
    [System.Drawing.Graphics]::FromImage(\$to).CopyFromScreen(\$at.Location, [System.Drawing.Point]::Empty, \$at.Size)
    \$to.Save('$(cygpath -w "$pictures/$name.png")')" || echo "::warning::no picture of $name"
  kill -0 "$pid" || { cat "$work/$name.log"; echo "::error::it closed by itself ($name)"; return 1; }
  taskkill /F /T /IM Context.exe > /dev/null
  wait "$pid" || true
}

"$out/Context-windows-x64-setup.exe" /S
ls -l "$home"
reg query 'HKCU\Software\Classes\context\shell\open\command' | grep -q 'Context.exe' ||
  { echo "::error::context:// links do not open the app"; exit 1; }

start live --smoke-load
echo "The console loaded."

# A computer with no network and no saved copy gets the page that says so.
status=0
said="$(CONTEXT_DESKTOP_UI_URL=https://nowhere.invalid/console start away --smoke-load)" || status=$?
echo "$said"
[ "$status" = 1 ] && grep -q '"failurePage":true' <<< "$said" ||
  { echo "::error::the page for no connection did not show"; exit 1; }

photograph live
CONTEXT_DESKTOP_UI_URL=https://nowhere.invalid/console photograph away

"$home/uninstall.exe" /S
for _ in $(seq 30); do [ -e "$app" ] || break; sleep 1; done
[ ! -e "$app" ] || { echo "::error::uninstalling left the app behind"; exit 1; }
echo "Installed, opened and removed."
