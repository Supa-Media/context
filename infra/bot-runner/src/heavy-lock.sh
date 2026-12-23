#!/bin/bash
# The box-wide build lock (SUPA-309, from the SUPA-241 build limit). Installed as pnpm, npm, npx and yarn in
# /usr/local/bin, first on the box's PATH and on a login shell's, with the real commands moved aside (Dockerfile), so
# every harness's helpers (Claude Code, Codex, Antigravity) reach it by name. A heavy command (install, test,
# typecheck, build, export, bundle, lint) waits until no other heavy command runs on the box, then runs; anything else
# runs at once. One `expo export` is 1.375 GiB resident and six Claude processes beside it filled a 4 GiB box
# (SUPA-241, 2026-12-19), so heavy commands take turns while several helpers edit code side by side.
#
# The lock is flock(1) on one file: the kernel drops it when the process holding it exits, crashes or is killed, so a
# dead holder never leaves it taken. This shell holds it and runs the real command without the lock's descriptor, so a
# server or daemon the command leaves behind never keeps it. A wait never runs past POOL_DEADLINE_MS, the time the
# run's helpers are stopped (`harnesses.js`). HEAVY_LOCK=0 (the runner Worker's HEAVY_LOCK variable) turns it off.
name=${0##*/}
lock=${HEAVY_LOCK_FILE:-/tmp/botrun/heavy.lock}

# The real command: the first one on PATH that is not this script, else the one the image moved aside.
real=""
IFS=: read -r -a dirs <<< "$PATH"
for dir in "${dirs[@]}" "${HEAVY_LOCK_REAL:-/usr/local/lib/heavy-lock/real}"; do
  candidate="${dir:-.}/$name"
  if [ -x "$candidate" ] && [ ! -d "$candidate" ] && ! [ "$candidate" -ef "$0" ]; then real=$candidate; break; fi
done
if [ -z "$real" ]; then
  echo "$name: command not found" >&2
  exit 127
fi

heavy=""
[ "$name" = yarn ] && [ $# -eq 0 ] && heavy="install"
for arg in "$@"; do
  case "$arg" in
    install|i|add|ci|update|up|rebuild|test|t|build|export|typecheck|tsc|precheck|check|lint|eslint|vitest|jest|bundle|esbuild|webpack|\
    install:*|test:*|build:*|export:*|typecheck:*|precheck:*|check:*|lint:*|bundle:*)
      heavy=$arg
      break ;;
  esac
done

# Not heavy, switched off, or already inside a heavy command (a script that runs pnpm again): run it now.
if [ -z "$heavy" ] || [ "${HEAVY_LOCK:-1}" = 0 ] || [ -n "${HEAVY_LOCK_HELD:-}" ]; then exec "$real" "$@"; fi
# No lock file (not in a run's box): never block the work.
if ! { exec 9>>"$lock"; } 2>/dev/null; then exec "$real" "$@"; fi

if ! flock -n 9; then
  holder=$(head -c 120 "$lock.who" 2>/dev/null | tr -cd 'A-Za-z0-9 ,:._-')
  if [[ "${POOL_DEADLINE_MS:-}" =~ ^[0-9]+$ ]]; then
    # Bash's own clock in microseconds, not `date`: some builds of date ignore %3N's width and print nanoseconds.
    now_us=${EPOCHREALTIME//[.,]/}
    left_ms=$(( POOL_DEADLINE_MS - 10#$now_us / 1000 ))
    if [ "$left_ms" -le 0 ]; then
      echo "heavy-lock: not starting $name $heavy: another build (${holder:-unknown}) holds the box and the run's deadline passed $(( -left_ms )) ms ago." >&2
      exit 75
    fi
    echo "heavy-lock: waiting for another build (${holder:-unknown}) to finish before $name $heavy; one heavy command runs at a time on this box, and this wait ends by the run's deadline." >&2
    if ! flock -w "$(( left_ms / 1000 )).$(printf '%03d' $(( left_ms % 1000 )))" 9; then
      echo "heavy-lock: gave up waiting for another build at the run's deadline; $name $heavy did not run." >&2
      exit 75
    fi
  else
    echo "heavy-lock: waiting for another build (${holder:-unknown}) to finish before $name $heavy; one heavy command runs at a time on this box." >&2
    flock 9
  fi
  echo "heavy-lock: the other build finished; starting $name $heavy." >&2
fi
printf '%s %s, pid %s' "$name" "$heavy" "$$" > "$lock.who" 2>/dev/null

# The command runs without descriptor 9 and is stopped with this shell, so the lock is held exactly as long as it runs.
HEAVY_LOCK_HELD=1 "$real" "$@" 0<&0 9>&- &
child=$!
trap 'kill -TERM "$child" 2>/dev/null' TERM INT HUP
while :; do
  wait "$child"
  status=$?
  kill -0 "$child" 2>/dev/null || break
done
exit "$status"
