/**
 * Ends a run whose main model has gone quiet. Three exit-137 runs on 2026-12-20 (Bug Basher's runner-log read, SUPA-208
 * thread z1ff, 2026-12-23) stopped writing model output 16, 34 and 80 minutes in, stayed alive, and were killed at the
 * 2-hour limit: the model made no work call near 110 minutes, so it never got the wrap-up note (`work.mjs` WRAP_UP), and
 * the box and its waiting mail were held for up to 106 silent minutes. The run saved no result row and kept no workspace.
 *
 * The orchestrator never waits longer than 2 minutes on one command (`prompts.js`) and a Claude Code tool call stops at
 * 10, so output that stays flat for RUN_IDLE_STOP_SECONDS (default 30 minutes) means the model is stuck. The runner then
 * stops only the model process (whatever writes the run's out.jsonl), never the container: the run's own last steps
 * (helper pool, `work end`, the secret check) go on as after a timeout, the run ends as 124 with `idleStopped`, the
 * workspace is kept, and the next run reconciles what is left. Helpers keep their own idle limit (`helperPool.mjs`).
 * A coordinator (SUPA-325) sleeps between short turns, so its quiet is normal: it is never stopped here.
 */
import { RUN_DIR } from "./container.js";

export const RUN_IDLE_STOP_SECONDS = 30 * 60;
/** Left by the stop; the launcher reads it as a timeout and the result read reports it. */
export const IDLE_STOP_FILE = `${RUN_DIR}/idle-stop`;
/** How long a stopped model gets to exit on SIGTERM before SIGKILL. */
export const IDLE_STOP_GRACE_SECONDS = 10;

/** RUN_IDLE_STOP_SECONDS from the runner's env, in ms: unset or malformed is the default, "0" turns it off. */
export function idleStopMsOf(value) {
  const raw = String(value ?? "").trim();
  if (!/^[0-9]{1,6}$/.test(raw)) return RUN_IDLE_STOP_SECONDS * 1000;
  return Number(raw) * 1000;
}

/**
 * The model's idle seconds when its run should be stopped now, else null. `probe` is `parseProbe()` of the poll;
 * `stopped` is the `startedAt` of the run already stopped, so one run is stopped once.
 */
export function idleStopDue({ run, probe, now, limitMs, stopped = null }) {
  if (!(limitMs > 0) || !run || run.coordinator || !(run.startedAt > 0) || stopped === run.startedAt) return null;
  if (!probe || !(probe.outMtimeMs > 0)) return null;
  const idleMs = now - probe.outMtimeMs;
  return idleMs >= limitMs ? Math.round(idleMs / 1000) : null;
}

/**
 * Run as root in the container: mark the stop, then SIGTERM every process whose stdout is the run's out.jsonl (the
 * `timeout` wrapper and the model under it, whichever harness), SIGKILL what is left after the grace. Prints
 * `stopped <n>`, or `none` (and removes the mark) when the model had already exited.
 */
export function idleStopCommand(graceSeconds = IDLE_STOP_GRACE_SECONDS) {
  const out = `${RUN_DIR}/out.jsonl`;
  return ["bash", "-c", [
    `mine() { for p in /proc/[0-9]*; do [ "$(readlink "$p/fd/1" 2>/dev/null)" = ${out} ] && printf '%s ' "\${p#/proc/}"; done; }`,
    `: > ${IDLE_STOP_FILE}`,
    "pids=$(mine)",
    `if [ -z "$pids" ]; then rm -f ${IDLE_STOP_FILE}; echo none; exit 0; fi`,
    "kill -TERM $pids 2>/dev/null",
    `for i in $(seq ${Number(graceSeconds) || 0}); do [ -z "$(mine)" ] && break; sleep 1; done`,
    'left=$(mine); [ -n "$left" ] && kill -KILL $left 2>/dev/null',
    "set -- $pids; echo stopped $#",
  ].join("\n")];
}
