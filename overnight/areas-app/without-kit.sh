#!/bin/sh
# Runs a check as it will run on main, where overnight/ doesn't exist: git is told, for this one command, that the folder
# isn't there. Nothing on disk and nothing in the real index changes. Usage: sh overnight/areas-app/without-kit.sh <command>
set -e
hide=$(mktemp -d)
trap 'rm -rf "$hide"' EXIT
cp "$(git rev-parse --git-path index)" "$hide/index"
echo "/overnight/" > "$hide/ignore"
GIT_INDEX_FILE="$hide/index" git rm -rfq --cached --ignore-unmatch overnight
GIT_INDEX_FILE="$hide/index" GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.excludesFile GIT_CONFIG_VALUE_0="$hide/ignore" "$@"
