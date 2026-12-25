#!/usr/bin/env bash
# Release the files one signing run made: both Macs, both Linuxes, and the feed
# that installed apps read.
#
#   bash packaging/publish.sh <run id>
#
# Everybody's app takes what this publishes, so each thing that could make it the
# wrong files is checked first. With DRY_RUN set it stops before publishing.
# Reads GITHUB_REPOSITORY, GH_TOKEN and MAC_SUMS, the file `check-signed.sh` wrote.
set -euo pipefail
run="$1"
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
fail() { echo "::error::$*"; exit 1; }
[[ "$run" =~ ^[0-9]+$ ]] || fail "The signing run is a number."

about() { gh api "repos/$GITHUB_REPOSITORY/actions/runs/$run" --jq "$1"; }
[ "$(about .path | cut -d@ -f1)" = .github/workflows/deploy-desktop.yml ] || fail "Run $run is not Deploy Desktop."
[ "$(about .event)" = workflow_dispatch ] || fail "Run $run was not started by hand."
[ "$(about .conclusion)" = success ] || fail "Run $run did not succeed."
# A branch can change the workflow that signs, so only main's own runs count.
[ "$(about .head_branch)" = main ] || fail "Run $run was not made from main."
commit="$(about .head_sha)"
case "$(gh api "repos/$GITHUB_REPOSITORY/compare/main...$commit" --jq .status)" in
  identical | behind) ;;
  *) fail "Run $run built a commit that is not on main." ;;
esac

files="$(mktemp -d)"
gh run download "$run" --repo "$GITHUB_REPOSITORY" --dir "$files/parts" --pattern 'context-rust-release-*'
mkdir "$files/release"
find "$files/parts" -type f -exec mv -n {} "$files/release/" \;
cd "$files/release"

zip="$(ls Context-*-arm64-mac.zip)"
version="${zip#Context-}"
version="${version%-arm64-mac.zip}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "$zip does not say a version."
# The names `context.lc/download` and installed apps ask for, and no others.
wanted="Context-$version-arm64-mac.zip Context-$version-mac.zip Context-linux-amd64.deb Context-linux-arm64.AppImage
Context-linux-arm64.deb Context-linux-x86_64.AppImage Context-mac-arm64.dmg Context-mac-x64.dmg"
[ "$(find . -type f | sed 's#^./##' | sort)" = "$(tr ' ' '\n' <<< "$wanted" | sort)" ] || { ls -l; fail "Run $run did not make the eight files."; }
if [ -z "${DRY_RUN:-}" ] || [ -n "${MAC_SUMS:-}" ]; then
  [ "$(wc -l < "${MAC_SUMS:?check-signed.sh writes it}")" -eq 4 ] && sha256sum --check --quiet "$MAC_SUMS" ||
    fail "These are not the Mac files whose signature was checked."
fi
for deb in *.deb; do
  [ "$(dpkg-deb -f "$deb" Version)" = "$version" ] || fail "$deb is not $version."
done
newest="$(newest_release)"
[ "$version" != "$newest" ] && [ "$(printf '%s\n%s\n' "$newest" "$version" | sort -V | tail -n 1)" = "$version" ] ||
  fail "$version is not above $newest, the newest release, so no installed app would take it."

node "$tauri_folder/packaging/write-feed.mjs" "$version" .
sha256sum ./*
[ -z "${DRY_RUN:-}" ] || { echo "Would publish v$version from $commit."; exit 0; }

# The release appears only once every file is in it. The tag goes on main's
# newest commit, like the Electron app's: a workflow's token may not tag one whose
# workflow files differ from that. The notes name the commit it was built from.
gh release create "v$version" ./* --repo "$GITHUB_REPOSITORY" --latest --title "v$version" \
  --notes "Context for Mac and Linux, rebuilt in Rust: a much smaller download that starts and stays lighter. Installed Mac apps update by themselves. Built from https://github.com/$GITHUB_REPOSITORY/tree/$commit."

# What an installed app reads next.
for _ in $(seq 12); do
  served="$(curl -fsSL "https://github.com/$GITHUB_REPOSITORY/releases/latest/download/latest-mac.yml" | sed -n 's/^version: //p')" || served=
  [ "$served" != "$version" ] || { echo "Installed apps are now offered $version."; exit 0; }
  sleep 10
done
fail "v$version is published, but the update file still says ${served:-nothing}."
