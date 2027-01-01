#!/bin/sh
# Run last, after any change to this kit: marks the commit every thread starts from.
set -e
date -u +"Sealed %Y-%m-%dT%H:%M:%SZ. The commit that last changed this file is where every overnight thread starts." > overnight/START
git add -A
git commit -qm "Seal the overnight start"
