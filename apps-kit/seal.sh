#!/bin/sh
# Run last, after any change to the kit: marks the commit a folder's work starts from.  sh apps-kit/seal.sh <folder> ...
set -e
for folder in "$@"; do date -u +"Sealed %Y-%m-%dT%H:%M:%SZ. The commit that last changed this file is where $folder starts." > "apps-kit/$folder/START"; done
git add -A
git commit -qm "Seal the start of $*"
