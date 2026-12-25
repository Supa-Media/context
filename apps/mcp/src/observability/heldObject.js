/**
 * One log line for each time a workspace object was held for a second or more, naming the call that held it
 * (docs/decisions/observability/call-counts.md). An object does one thing at a time, so while it computes every other
 * call queues, and those that queue too long are refused. On 2026-12-25 two such bursts each followed a call that
 * computed for over a second, and nothing said which call.
 *
 * An object's clock stands still while it computes, so a call cannot time itself: it ends at the clock of its last
 * wait. The next thing the object runs reads a clock that has moved on. `heldMs` is that difference, from the call's
 * last wait to the object's next reading, taken by the next call to start or end here, or by a timer set as the call
 * ended, whichever runs first. It is time the object was not free, not a CPU figure.
 *
 * Not seen: computing a call did before its last wait, which is inside `earlierMs` with the waiting itself. And where
 * a call already under way resumed first (`othersOpen` is above 0), part of `heldMs` can be that call's.
 *
 * The line is written from the call's own timer, so Cloudflare files it under that call's request, whose trace is the
 * gateway request that made it: no id or route is passed in. A timer that never runs writes nothing, so idle time is
 * never taken for a held object. Holds cannot overlap, so an object writes at most one line a second.
 */

/** An object held at least this long is logged. */
export const HELD_MS = 1_000;

const OP = /^[a-z][a-z0-9._-]{0,63}$/i;

/**
 * `later` keeps a promise alive past the answer (`state.waitUntil`), and `workspaceId` is asked only for a line.
 * `began()` is called as a call starts and answers the clock; `ended(...)` as it, or one step of the alarm, ends.
 */
export function heldObject({ later, workspaceId, now = Date.now, log = (line) => console.log(line) }) {
  let startedAt = null;
  let calls = 0;
  let open = 0;
  /** The last call to end, until the object's clock is next read. */
  let last = null;

  const read = () => {
    const at = now();
    if (last !== null) last.next = at;
    last = null;
    return at;
  };

  const settle = (held) => {
    if (held === last) read();
    const heldMs = held.next - held.at;
    if (!(heldMs >= HELD_MS)) return;
    log(JSON.stringify({ event: "workspace_object_held", ...held.line, workspaceId: workspaceId(), heldMs }));
  };

  return {
    began() {
      const at = read();
      startedAt ??= at;
      calls += 1;
      open += 1;
      return at;
    },
    /** Never throws. */
    ended(op, caller, began, rowsRead) {
      try {
        const before = last;
        const at = read();
        // The alarm's steps that ended at one clock ran with no wait between them, so any of them may be what held it.
        const steps = caller === "alarm" ? [...(before?.at === at ? (before.line.steps ?? []) : []), ...(op === "alarm" ? [] : [op.slice(6)])] : undefined;
        // A step of the alarm ends inside it: the alarm is still open.
        if (!op.startsWith("alarm.")) open = Math.max(0, open - 1);
        const line = {
          op: OP.test(op) ? op : "other",
          caller,
          earlierMs: at - began,
          rowsRead,
          ...(steps ? { steps } : {}),
          othersOpen: open,
          // A young object with few calls has just restarted, and is reading everything for the first time.
          objectAgeMs: at - (startedAt ?? at),
          objectCalls: calls,
        };
        const held = { at, next: at, line };
        last = held;
        later(new Promise((resolve) => setTimeout(resolve, 0)).then(() => settle(held)).catch(() => {}));
      } catch {
        // Logging never fails a call.
      }
    },
  };
}
