#!/bin/sh
# Waits up to 8 minutes for the finished plan, then brings this checkout to it. Prints SEALED or NOT YET.
branch=claude/project-thread-j269fu
tries=0
while [ "$tries" -lt 9 ]; do
  if git fetch -q origin "+$branch:refs/remotes/origin/$branch" && git cat-file -e "origin/$branch:convex-kit/SEALED" 2>/dev/null; then
    if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
      echo "The plan is sealed, but this checkout has changed files. Put them back, then run this again."
      exit 1
    fi
    # Only ever moves a checkout that holds no work of its own.
    if git merge-base --is-ancestor HEAD "origin/$branch"; then git checkout -q -B convex-work "origin/$branch"; fi
    echo SEALED
    exit 0
  fi
  tries=$((tries + 1))
  [ "$tries" -lt 9 ] && sleep 60
done
echo "NOT YET"
