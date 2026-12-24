#!/usr/bin/env bash
# Fetch the Electron app people have, for this Mac's processor, and print where it is.
#
#   bash verify/released-app.sh <folder>
#
# Not a build of the source: signed, packaged, and the size somebody downloads.
set -euo pipefail
folder="$1"
case "$(uname -m)" in arm64) arch=arm64 ;; *) arch=x64 ;; esac
tag="$(gh api "repos/$GITHUB_REPOSITORY/releases?per_page=50" -q '[.[].tag_name | select(test("^v[0-9]+[.][0-9]+[.][0-9]+$"))][0]')"
mkdir -p "$folder"
gh release download "$tag" --repo "$GITHUB_REPOSITORY" --pattern "Context-mac-$arch.dmg" --dir "$folder"
ls -l "$folder" >&2
mount="$(mktemp -d)"
hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$folder/Context-mac-$arch.dmg" > /dev/null
ditto "$mount/Context.app" "$folder/Context.app"
hdiutil detach "$mount" -quiet
echo "$folder/Context.app"
