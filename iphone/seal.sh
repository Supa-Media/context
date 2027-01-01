#!/bin/sh
# Run last, after any change to this kit: marks the commit every thread starts from.
set -e
date -u +"Sealed %Y-%m-%dT%H:%M:%SZ. The commit that last changed this file is where every thread of the iPhone work starts." > iphone/SEALED
git add -A
git commit -qm "Seal the iPhone kit

Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_016cqCvds4ApcybFgwTE3vUP"
