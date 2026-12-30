#!/bin/bash
# The box-wide build lock (SUPA-309, from the SUPA-241 build limit), sized by what each process does (SUPA-317).
# Installed as pnpm, npm, npx, yarn, tsc, vitest, jest and expo in /usr/local/bin, first on the box's PATH and on a
# login shell's, with any real global commands moved aside (Dockerfile), so every harness's helpers (Claude Code, Codex,
# Antigravity) reach it by name. A heavy command (install, test, typecheck, build, export, bundle, lint) waits for a
# heavy slot; anything else runs at once. One `expo export` is 1.375 GiB resident and six Claude processes beside it
# filled a 4 GiB box (SUPA-241, 2026-12-19), while a helper that reads or edits code is about 0.16 GiB.
#
# Helper classes (SUPA-317, brief projects/helper-classes-and-budgets/brief.md), on unless HELPER_CLASSES=0:
# - Every live light process (the main run, `light.main`, and each helper, `light.helper-<group>`) holds a flock on its
#   own file in /tmp/botrun for its whole life; `light-run` (this script under that name) takes it for a helper.
# - Heavy commands share slots, `heavy.slot.1` to `heavy.slot.N`: N is 1 on a 4 or 6 GiB box, 2 on 8 GiB, 4 on 12 GiB
#   (about one per vCPU), or HEAVY_SLOTS, or INBOX_BUILD_LIMIT (1 to 6).
# - Helper starts and heavy starts decide under one short lock, `admission.lock`, and keep this bound:
#     1 GiB + 0.5 GiB x live light processes + 1.5 GiB x held heavy slots <= box memory
#   A heavy start also needs the live free memory (the lower of MemAvailable and the cgroup's limit minus its use, file
#   cache the kernel can drop not counted as used) to hold about 1.5 GiB more, plus what the slots already held may still grow to before their peak.
# - A typecheck or a precheck is a big heavy command: the app's typecheck alone peaks at 4.4 GiB (measured 2026-12-24),
#   so it wants 4.5 GiB free, or all but 2 GiB of a smaller box. After HEAVY_PATIENCE_S (5 minutes) it
#   starts on the ordinary 1.5 GiB, so threads that all wait for one another's memory never wait for good.
# - A heavy command that waits holds `heavy.wait.<pid>`. While one waits and no slot is held, helpers start only if a
#   heavy slot would still fit beside them, so helpers drain until it can start. Running helpers are never stopped.
# - Every heavy command holds a shared flock on `heavy.lock` while it runs, so the single-lock path below (and an older
#   copy of this script) holding it exclusively never overlaps a slot holder.
# - If the lock files cannot be opened in a run's box, the command does not run: exit 75. A box with no /tmp/botrun
#   (not a run's box) runs it unlocked, as before.
#
# Every lock is flock(1): the kernel drops it when its holder exits, crashes or is killed, so a dead holder never
# keeps a slot. This shell holds the locks and runs the real command without their descriptors, so a server or daemon
# the command leaves behind never keeps them. A wait never runs past POOL_DEADLINE_MS, the time the run's helpers are
# stopped (`harnesses.js`): it exits 75. HEAVY_LOCK=0 (the runner Worker's HEAVY_LOCK variable) turns all of it off;
# HELPER_CLASSES=0 (the runner Worker's HELPER_CLASSES, or the `runner.helper-classes` flag off) goes back to one
# exclusive `heavy.lock`, one heavy command at a time, exactly as before.
name=${0##*/}
lock=${HEAVY_LOCK_FILE:-/tmp/botrun/heavy.lock}
lockdir=${lock%/*}
classes=1
[ "${HELPER_CLASSES:-1}" = 0 ] && classes=0
mode=command
if [ "$name" = light-run ]; then mode=light
elif [ "$name" = heavy-lock.sh ]; then
  case "${1:-}" in
    --status) mode=status; shift ;;
    --light) mode=light; shift ;;
  esac
fi

# Budgets, in MiB (the brief's table): page cache and kernel, one light process with what it runs outside the lock,
# one heavy command, and the extra live memory a heavy start wants on top of its own.
RESERVE=1024
LIGHT_MIB=512
HEAVY_MIB=1536
BIG_MIB=4608
MARGIN_MIB=${HEAVY_MARGIN_MIB:-128}
[[ "$MARGIN_MIB" =~ ^[0-9]+$ ]] || MARGIN_MIB=128
PATIENCE=${HEAVY_PATIENCE_S:-300}
[[ "$PATIENCE" =~ ^[0-9]+$ ]] || PATIENCE=300
POLL=${HEAVY_POLL_S:-1}
[[ "$POLL" =~ ^[0-9]+(\.[0-9]+)?$ ]] || POLL=1
MEMINFO=${HEAVY_MEMINFO:-/proc/meminfo}
CGROUP=${HEAVY_CGROUP:-/sys/fs/cgroup}
PROC=${HEAVY_PROC:-/proc}

# Whole MiB as GiB with one decimal.
gib() { local t=$(( ($1 * 10 + 512) / 1024 )); echo "$(( t / 10 )).$(( t % 10 ))"; }

# Milliseconds left before the run's deadline, or nothing when there is none. Bash's own clock in microseconds, not
# `date`: some builds of date ignore %3N's width and print nanoseconds.
left_ms() {
  [[ "${POOL_DEADLINE_MS:-}" =~ ^[0-9]+$ ]] || return 0
  local now_us=${EPOCHREALTIME//[.,]/}
  echo $(( POOL_DEADLINE_MS - 10#$now_us / 1000 ))
}

# The cgroup's memory limit in MiB (v2 memory.max, else v1 memory.limit_in_bytes), or nothing when it has none.
cgroup_limit() {
  local v=""
  if [ -r "$CGROUP/memory.max" ]; then v=$(< "$CGROUP/memory.max")
  elif [ -r "$CGROUP/memory/memory.limit_in_bytes" ]; then v=$(< "$CGROUP/memory/memory.limit_in_bytes"); fi
  # v1 says "no limit" with a number near 2^63; anything past a petabyte is no limit.
  [[ "$v" =~ ^[0-9]{1,15}$ ]] && echo $(( v / 1048576 ))
}

# Bytes of file cache in the cgroup that the kernel drops when a program wants the memory: file and slab pages, less
# those still to be written and those running programs have mapped. A box fills with cache as it reads files, and
# `memory.current` counts all of it (3.4 GiB "free" on a box with 7.1 GiB available, measured 2026-12-24). 0 when the
# numbers can't be read. $1: memory.stat; v1's hierarchy totals are named total_*.
cgroup_cache() {
  local bytes
  bytes=$(awk '{ v[$1] = $2 } END {
    t = ("total_active_file" in v) ? "total_" : ""
    c = v[t "active_file"] + v[t "inactive_file"] + v["slab_reclaimable"]
    c -= t == "" ? v["file_dirty"] + v["file_writeback"] + v["file_mapped"] : v["total_dirty"] + v["total_writeback"] + v["total_mapped_file"]
    printf "%.0f", (c > 0 ? c : 0) }' "$1" 2>/dev/null)
  [[ "$bytes" =~ ^[0-9]{1,15}$ ]] && echo "$bytes" || echo 0
}

# The cgroup's free room in MiB (limit minus use, droppable file cache not counted as used), or nothing when it has no
# limit.
cgroup_free() {
  local max="" cur="" stat="$CGROUP/memory.stat" cache
  if [ -r "$CGROUP/memory.max" ] && [ -r "$CGROUP/memory.current" ]; then
    max=$(< "$CGROUP/memory.max"); cur=$(< "$CGROUP/memory.current")
  elif [ -r "$CGROUP/memory/memory.limit_in_bytes" ] && [ -r "$CGROUP/memory/memory.usage_in_bytes" ]; then
    max=$(< "$CGROUP/memory/memory.limit_in_bytes"); cur=$(< "$CGROUP/memory/memory.usage_in_bytes")
    stat="$CGROUP/memory/memory.stat"
  fi
  [[ "$max" =~ ^[0-9]{1,15}$ ]] && [[ "$cur" =~ ^[0-9]+$ ]] || return 0
  cache=$(cgroup_cache "$stat")
  [ "$cache" -gt "$cur" ] && cache=$cur
  local free=$(( (max - cur + cache) / 1048576 ))
  [ "$free" -lt 0 ] && free=0
  echo "$free"
}

meminfo_mib() { local kib; kib=$(awk -v k="$1:" '$1 == k { print $2; exit }' "$MEMINFO" 2>/dev/null); [[ "$kib" =~ ^[0-9]+$ ]] && echo $(( kib / 1024 )); }

# The box: its memory (the lower of MemTotal and the cgroup's limit, or BOX_MEMORY_MIB), the Cloudflare size that
# memory is (a VM's MemTotal is a little under its size), and its heavy slots.
box_size() {
  local total limit
  total=$(meminfo_mib MemTotal)
  limit=$(cgroup_limit)
  MEM_MIB=${total:-0}
  if [ -n "$limit" ] && { [ "$MEM_MIB" -eq 0 ] || [ "$limit" -lt "$MEM_MIB" ]; }; then MEM_MIB=$limit; fi
  [[ "${BOX_MEMORY_MIB:-}" =~ ^[0-9]+$ ]] && MEM_MIB=$BOX_MEMORY_MIB
  if [ "$MEM_MIB" -le 4608 ]; then BOX_MIB=4096 BOX_LABEL=Standard-1 BOX_VCPU=0.5 SLOTS=1
  elif [ "$MEM_MIB" -le 6656 ]; then BOX_MIB=6144 BOX_LABEL=Standard-2 BOX_VCPU=1 SLOTS=1
  elif [ "$MEM_MIB" -le 9216 ]; then BOX_MIB=8192 BOX_LABEL=Standard-3 BOX_VCPU=2 SLOTS=2
  else BOX_MIB=12288 BOX_LABEL=Standard-4 BOX_VCPU=4 SLOTS=4; fi
  if [[ "${HEAVY_SLOTS:-}" =~ ^[1-6]$ ]]; then SLOTS=$HEAVY_SLOTS
  elif [[ "${INBOX_BUILD_LIMIT:-}" =~ ^[1-6]$ ]]; then SLOTS=$INBOX_BUILD_LIMIT; fi
}

# Live memory: FREE_MIB, the lower of MemAvailable and the cgroup's free room; FREE_KNOWN=0 when neither is readable.
live_memory() {
  local avail cg
  avail=$(meminfo_mib MemAvailable)
  cg=$(cgroup_free)
  FREE_KNOWN=1
  if [ -n "$avail" ] && [ -n "$cg" ]; then FREE_MIB=$(( avail < cg ? avail : cg ))
  elif [ -n "$avail" ]; then FREE_MIB=$avail
  elif [ -n "$cg" ]; then FREE_MIB=$cg
  else FREE_MIB=0; FREE_KNOWN=0; fi
}

# True when some process holds a lock on the file. A shared probe, so two probes never see each other; a file that
# cannot be opened counts as held.
held() { { flock -n -s 3; } 2>/dev/null 3<"$1" && return 1; return 0; }

# LIGHT (live light processes, the main run included), HELPERS (those that are helpers), HELD (heavy slots held, their
# holders' pids in HOLDERS) and WAITERS (heavy commands waiting), counted from the locks held now.
measure() {
  LIGHT=0 HELPERS=0 HELD=0 WAITERS=0 HOLDERS=""
  local f pid
  for f in "$lockdir"/light.*; do
    [ -e "$f" ] && held "$f" || continue
    LIGHT=$(( LIGHT + 1 ))
    [ "${f##*/}" = light.main ] || HELPERS=$(( HELPERS + 1 ))
  done
  for f in "$lockdir"/heavy.slot.*; do
    case "$f" in *.pid) continue ;; esac
    [ -e "$f" ] && held "$f" || continue
    HELD=$(( HELD + 1 ))
    # A holder whose pid is not written yet counts as not grown at all.
    pid=$(head -c 40 "$f.pid" 2>/dev/null)
    [[ "$pid" =~ ^[0-9]+:[0-9]+$ ]] || pid=none:$HEAVY_MIB
    HOLDERS+=" $pid"
  done
  for f in "$lockdir"/heavy.wait.*; do
    [ -e "$f" ] && held "$f" && WAITERS=$(( WAITERS + 1 ))
  done
  return 0
}

# Every process as "pid ppid rss-KiB comm", from /proc/<pid>/stat (the command name may hold spaces and parentheses).
processes() {
  local page
  page=$(getconf PAGESIZE 2>/dev/null)
  [[ "$page" =~ ^[0-9]+$ ]] || page=4096
  cat "$PROC"/[0-9]*/stat 2>/dev/null | awk -v page="$(( page / 1024 ))" '{
    i = index($0, " ("); n = split($0, part, ") "); split(part[n], f, " ")
    comm = substr($0, i + 2, length($0) - length(part[n]) - i - 3)
    gsub(/[^A-Za-z0-9._:-]/, "_", comm)
    print substr($0, 1, i - 1), f[2], f[22] * page, comm
  }'
}

# MiB the held heavy slots may still grow by: each holder's process tree ("pid:MiB") against its own budget.
still_growing() {
  [ -n "${HOLDERS// /}" ] || { echo 0; return; }
  processes | awk -v roots="$HOLDERS" '
    { ppid[$1] = $2; rss[$1] = $3 }
    END {
      m = split(roots, r, " "); total = 0
      for (k = 1; k <= m; k++) {
        split(r[k], h, ":"); sum = 0
        for (p in ppid) { x = p; d = 0; while (x != "" && x != "0" && d < 64) { if (x == h[1]) { sum += rss[p]; break } x = ppid[x]; d++ } }
        left = h[2] - int(sum / 1024); if (left > 0) total += left
      }
      print total
    }'
}

# Helpers that fit now beside the main run, by the bound, with `$1` heavy slots counted.
fit_beside() { local n=$(( (BOX_MIB - RESERVE - HEAVY_MIB * $1) / LIGHT_MIB - 1 )); [ "$n" -lt 0 ] && n=0; echo "$n"; }

# Heavy slots counted when a helper starts: those held, or one while a heavy command waits and none is held.
slots_for_helpers() { if [ "$WAITERS" -gt 0 ] && [ "$HELD" -eq 0 ]; then echo 1; else echo "$HELD"; fi; }

# MiB this command may grow to: what it wants free before it starts, and what its slot is counted at.
budget() {
  local need=$HEAVY_MIB
  if [ -n "$big" ]; then need=$(( BIG_MIB < BOX_MIB - 2048 ? BIG_MIB : BOX_MIB - 2048 )); fi
  echo "$need"
}

# May one more heavy command start now? WHY says why not.
heavy_fits() {
  WHY=""
  if [ "$HELD" -ge "$SLOTS" ]; then
    WHY="heavy-lock: waiting; heavy slots $HELD of $SLOTS in use. Keep editing; do not start another build."
    return 1
  fi
  if [ $(( RESERVE + LIGHT_MIB * LIGHT + HEAVY_MIB * (HELD + 1) )) -gt "$BOX_MIB" ]; then
    local beside="a heavy command"
    [ "$HELD" -gt 0 ] && beside="$(( HELD + 1 )) heavy commands"
    WHY="heavy-lock: waiting for helpers to finish; $HELPERS helpers running, $(fit_beside $(( HELD + 1 ))) fit beside $beside."
    return 1
  fi
  live_memory
  if [ "$FREE_KNOWN" = 1 ]; then
    local need
    need=$(budget)
    [ "$SECONDS" -ge "$PATIENCE" ] && need=$HEAVY_MIB
    need=$(( need + MARGIN_MIB + $(still_growing) ))
    if [ "$FREE_MIB" -lt "$need" ]; then
      WHY="heavy-lock: waiting; only $(gib "$FREE_MIB") GiB memory free, a heavy command needs about $(gib "$need") GiB. Keep editing; do not start another build."
      return 1
    fi
  fi
  return 0
}

ensure() { [ -e "$1" ] || : >> "$1"; } 2>/dev/null

# --- work budget's numbers (`budget.mjs`), one `key=value` a line.
if [ "$mode" = status ]; then
  if [ -d "$lockdir" ] && ! { ensure "$lockdir/admission.lock" && [ -r "$lockdir/admission.lock" ]; }; then
    echo "heavy-lock: cannot open the lock files; work budget did not run." >&2
    exit 75
  fi
  box_size
  measure
  live_memory
  h=$(slots_for_helpers)
  echo "classes=$classes"
  echo "label=$BOX_LABEL"
  echo "box_mib=$BOX_MIB"
  echo "vcpu=$BOX_VCPU"
  echo "mem_mib=$MEM_MIB"
  echo "free_mib=$FREE_MIB"
  echo "free_known=$FREE_KNOWN"
  echo "light=$LIGHT"
  echo "helpers=$HELPERS"
  echo "held=$HELD"
  echo "slots=$SLOTS"
  echo "waiters=$WAITERS"
  echo "counted_slots=$h"
  echo "fit=$(fit_beside "$h")"
  if [ "${1:-}" = --top ]; then
    processes | sort -k3,3nr | head -5 | while read -r _pid _ppid kib comm; do echo "top=$(( kib / 1024 )) $comm"; done
  fi
  exit 0
fi

# --- light-run ID COMMAND...: a helper (or any light process) starts when the bound allows one more, and holds its
# light lock while it runs.
if [ "$mode" = light ]; then
  id=${1:-}
  shift
  if ! [[ "$id" =~ ^[A-Za-z0-9_-]{1,40}$ ]] || [ $# -eq 0 ]; then echo "light-run: usage: light-run ID COMMAND..." >&2; exit 64; fi
  if [ "$classes" = 0 ] || [ "${HEAVY_LOCK:-1}" = 0 ] || [ ! -d "$lockdir" ]; then exec "$@"; fi
  if ! { ensure "$lockdir/admission.lock" && ensure "$lockdir/light.$id" && exec 5<"$lockdir/admission.lock" 8<"$lockdir/light.$id"; } 2>/dev/null; then
    echo "light-run: cannot open the lock files; helper $id did not start." >&2
    exit 75
  fi
  said=""
  while :; do
    if flock -w 30 5; then
      box_size
      measure
      h=$(slots_for_helpers)
      if [ $(( RESERVE + LIGHT_MIB * (LIGHT + 1) + HEAVY_MIB * h )) -le "$BOX_MIB" ] && flock -n -x 8; then
        flock -u 5
        break
      fi
      flock -u 5
      why="light-run: helper $id waits to start; $HELPERS helpers running, $(fit_beside "$h") fit now."
      [ "$why" != "$said" ] && echo "$why" >&2
      said=$why
    fi
    left=$(left_ms)
    if [ -n "$left" ] && [ "$left" -le 0 ]; then echo "light-run: gave up waiting at the run's deadline; helper $id did not start." >&2; exit 75; fi
    sleep "$POLL"
  done
  exec 5<&-
  "$@" 8<&-
  exit $?
fi

# --- A command by name.
# The real command: the first one on PATH that is not this script, else the one the image moved aside, else (for the
# tools a repository installs) its node_modules/.bin, from here up.
real=""
IFS=: read -r -a dirs <<< "$PATH"
for dir in "${dirs[@]}" "${HEAVY_LOCK_REAL:-/usr/local/lib/heavy-lock/real}"; do
  candidate="${dir:-.}/$name"
  if [ -x "$candidate" ] && [ ! -d "$candidate" ] && ! [ "$candidate" -ef "$0" ]; then real=$candidate; break; fi
done
if [ -z "$real" ]; then
  case "$name" in
    tsc|vitest|jest|expo)
      dir=$PWD
      while [ -n "$dir" ]; do
        candidate="$dir/node_modules/.bin/$name"
        if [ -x "$candidate" ] && [ ! -d "$candidate" ] && ! [ "$candidate" -ef "$0" ]; then real=$candidate; break; fi
        [ "$dir" = / ] && break
        dir=${dir%/*}
        [ -z "$dir" ] && dir=/
      done ;;
  esac
fi
if [ -z "$real" ]; then
  echo "$name: command not found" >&2
  exit 127
fi

heavy=""
case "$name" in
  # A typecheck, unless it only prints its version, help or config.
  tsc)
    heavy=typecheck
    for arg in "$@"; do case "$arg" in -v|--version|-h|--help|--init|--showConfig) heavy=""; break ;; esac; done ;;
  # A full test run; one named test file (or a few) stays light.
  vitest|jest)
    heavy=test
    for arg in "$@"; do
      case "$arg" in
        -v|--version|-h|--help|--listTests|--showConfig) heavy=""; break ;;
        -*) ;;
        *.test.*|*.spec.*|*/__tests__/*|*/test/*.*|*/tests/*.*) heavy="" ;;
      esac
    done ;;
  # An export or a native build; `expo start` and the rest stay light.
  expo)
    for arg in "$@"; do case "$arg" in export|export:*|prebuild|run:*) heavy=$arg; break ;; esac; done ;;
  *)
    [ "$name" = yarn ] && [ $# -eq 0 ] && heavy="install"
    for arg in "$@"; do
      case "$arg" in
        install|i|add|ci|update|up|rebuild|test|t|build|export|typecheck|tsc|precheck|check|lint|eslint|vitest|jest|bundle|esbuild|webpack|\
        install:*|test:*|build:*|export:*|typecheck:*|precheck:*|check:*|lint:*|bundle:*)
          heavy=$arg
          break ;;
      esac
    done ;;
esac

big=""
case "$name $heavy" in *" typecheck"|*" typecheck:"*|*" tsc"|*" precheck"|*" precheck:"*) big=1 ;; esac

# A repository may leave a heavy command to GitHub (SUPA-403): its scripts/bot-machine.mjs, found from here up, exits 3
# with the reason. Any other end, a crash or ten seconds without an answer included, never blocks the command.
if [ -n "$heavy" ] && [ "${BOT_LEAVE_FULL_RUNS:-0}" = 1 ] && [ "${HEAVY_LOCK:-1}" != 0 ] && [ -z "${HEAVY_LOCK_HELD:-}" ]; then
  dir=$PWD
  while [ -n "$dir" ]; do
    if [ -f "$dir/scripts/bot-machine.mjs" ]; then
      timeout "${HEAVY_RULE_S:-10}" node "$dir/scripts/bot-machine.mjs" refuse "$name" "$@"
      [ $? -eq 3 ] && exit 3
      break
    fi
    dir=${dir%/*}
  done
fi

# With helper classes off, tsc, vitest, jest and expo by name run straight through, as before they were wrapped.
[ "$classes" = 0 ] && case "$name" in tsc|vitest|jest|expo) heavy="" ;; esac
# Not heavy, switched off, or already inside a heavy command (a script that runs pnpm again): run it now.
if [ -z "$heavy" ] || [ "${HEAVY_LOCK:-1}" = 0 ] || [ -n "${HEAVY_LOCK_HELD:-}" ]; then exec "$real" "$@"; fi

# The single lock, one heavy command at a time on the box (SUPA-309), kept whole for HELPER_CLASSES=0.
legacy_lock() {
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
}
[ "$classes" = 0 ] && legacy_lock "$@"

# --- Heavy slots (SUPA-317).
# Not in a run's box: never block the work.
[ -d "$lockdir" ] || exec "$real" "$@"
cannot_open() { echo "heavy-lock: cannot open the lock files; $name $heavy did not run." >&2; exit 75; }
box_size
# Every lock file opens before anything waits: one that cannot is a refusal, never an unlocked run.
{ ensure "$lock" && ensure "$lockdir/admission.lock" && exec 9<"$lock" 5<"$lockdir/admission.lock"; } 2>/dev/null || cannot_open
for (( i = 1; i <= SLOTS; i++ )); do
  { ensure "$lockdir/heavy.slot.$i" && exec 4<"$lockdir/heavy.slot.$i"; } 2>/dev/null || cannot_open
done
exec 4<&-

deadline_passed() {
  local left
  left=$(left_ms)
  [ -n "$left" ] && [ "$left" -le 0 ] || return 1
  echo "heavy-lock: gave up waiting at the run's deadline; $name $heavy did not run." >&2
  exit 75
}

# A shared hold on the single lock: beside other slot holders, never beside its exclusive holder.
if ! flock -n -s 9; then
  holder=$(head -c 120 "$lock.who" 2>/dev/null | tr -cd 'A-Za-z0-9 ,:._-')
  echo "heavy-lock: waiting for another build (${holder:-unknown}) that holds the whole box to finish before $name $heavy." >&2
  while ! flock -w 1 -s 9; do deadline_passed; done
fi

# One slot, taken under the admission lock only when the bound and the live memory allow it.
take_slot() {
  local i
  for (( i = 1; i <= SLOTS; i++ )); do
    { exec 4<"$lockdir/heavy.slot.$i"; } 2>/dev/null || cannot_open
    if flock -n -x 4; then
      SLOT=$i
      { rm -f "$lockdir/heavy.slot.$i.pid"; printf '%s:%s' "$$" "$(budget)" > "$lockdir/heavy.slot.$i.pid"; } 2>/dev/null
      return 0
    fi
    exec 4<&-
  done
  return 1
}
waiting=""
said=""
while :; do
  if flock -w 30 5; then
    measure
    if heavy_fits && take_slot; then
      flock -u 5
      break
    fi
    [ -n "$WHY" ] || WHY="heavy-lock: waiting; heavy slots $HELD of $SLOTS in use. Keep editing; do not start another build."
    # Counted as waiting before the admission lock is let go, so no helper starts in between.
    if [ -z "$waiting" ]; then
      { ensure "$lockdir/heavy.wait.$$" && exec 6<"$lockdir/heavy.wait.$$"; } 2>/dev/null || { flock -u 5; cannot_open; }
      # A status check may hold the file for a moment while it looks, so wait for it; still refused, try again next time.
      flock -w 5 -x 6 && waiting=1
    fi
    flock -u 5
    [ "$WHY" != "$said" ] && echo "$WHY" >&2
    said=$WHY
  fi
  deadline_passed
  sleep "$POLL"
done
exec 5<&-
if [ -n "$waiting" ]; then
  exec 6<&-
  rm -f "$lockdir/heavy.wait.$$" 2>/dev/null
  echo "heavy-lock: heavy slot $SLOT of $SLOTS is free; starting $name $heavy." >&2
fi

# The command runs without the locks' descriptors and is stopped with this shell, so the slot is held exactly as long
# as it runs.
HEAVY_LOCK_HELD=1 "$real" "$@" 0<&0 4<&- 9<&- &
child=$!
trap 'kill -TERM "$child" 2>/dev/null' TERM INT HUP
while :; do
  wait "$child"
  status=$?
  kill -0 "$child" 2>/dev/null || break
done
exit "$status"
