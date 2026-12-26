#!/usr/bin/env bash
# Wait for a file that another job of this same run attaches, and download it.
#
#   bash packaging/await-artifact.sh <name> <folder>
#
# Needs GH_TOKEN, to read this run. It gives up when the run has a failed job,
# or after 40 minutes.
set -euo pipefail
name="$1" folder="$2"
run="repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
for _ in $(seq 160); do
  # One slow answer from GitHub is not the end of the wait.
  # What it printed instead of a number is its complaint, not a count.
  found="$(gh api "$run/artifacts?name=$name" --jq .total_count)" || found=0
  if [ "$found" -gt 0 ]; then
    gh run download "$GITHUB_RUN_ID" --repo "$GITHUB_REPOSITORY" --name "$name" --dir "$folder"
    exit 0
  fi
  failed="$(gh api "$run/jobs" --jq '[.jobs[] | select(.conclusion == "failure" or .conclusion == "cancelled")] | length')" || failed=0
  [ "$failed" = 0 ] || { echo "::error::Another job of this run failed, so $name will not come."; exit 1; }
  sleep 15
done
echo "::error::$name did not come in 40 minutes."
exit 1
