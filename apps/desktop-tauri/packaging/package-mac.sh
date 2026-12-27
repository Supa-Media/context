#!/usr/bin/env bash
# Build an unsigned Mac app and wrap it: `build-mac.sh`, then `wrap-mac.sh`.
#
#   bash packaging/package-mac.sh arm64|x64 [preview|release]
set -euo pipefail
folder="$(dirname "$0")"
bash "$folder/build-mac.sh" "$@"
bash "$folder/wrap-mac.sh" "$@"
