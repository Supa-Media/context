#!/bin/sh
# Run last, after any change to this kit: marks the commit every thread starts from.
set -e
date -u +"Sealed %Y-%m-%dT%H:%M:%SZ. The commit that last changed this file is where every thread of the Convex removal starts." > convex-kit/SEALED
git add -A
git commit -qm "Seal the Convex removal kit

Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_016cqCvccLcH8yoqGpoaGhvg"
