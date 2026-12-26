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
 * Not seen: computing a call did before its last wait, or a step of the alarm between two of its waits. It is inside
 * `earlierMs` with the waiting itself. Part of `heldMs` can also be other work that resumed first: a call under way
 * (`othersOpen`), or work `othersOpen` does not count, left running after an answer or as a socket closed.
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
 * `began()` is called as a call starts and answers the clock, `ended(...)` as it ends, and `step(name)` as each step
 * of the alarm starts. None of them throws.
 */
export function heldObject({ later, workspaceId, now = Date.now, log = (line) => console.log(line) }) {
  let startedAt = null;
  let calls = 0;
  let open = 0;
  /** What ran last, until the object's clock is next read. */
  let last = null;
  /** The alarm under way: when it began, and the step it started last. */
  let alarm = null;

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

  /** Watch from the clock at `at` until the object can run something else. */
  const watch = (at, line, othersOpen) => {
    // A young object with few calls has just restarted, and is reading everything for the first time.
    const held = { at, next: at, line: { ...line, othersOpen, objectAgeMs: at - (startedAt ?? at), objectCalls: calls } };
    last = held;
    later(new Promise((resolve) => setTimeout(resolve, 0)).then(() => settle(held)).catch(() => {}));
  };

  /**
   * The alarm's steps that ran since its last wait: any of them may be what held the object. A step that starts at the
   * clock the last one was noted at joins its list; after a wait, the list is the step that waited and the new one.
   */
  const stepsAt = (at, before, name) => {
    const ran = before?.at === at && before.line.steps ? before.line.steps : alarm?.step ? [alarm.step] : [];
    return name === null ? ran : [...ran, name];
  };

  return {
    began({ isAlarm = false } = {}) {
      const at = read();
      startedAt ??= at;
      calls += 1;
      open += 1;
      if (isAlarm) alarm = { at, step: null };
      return at;
    },
    /** A step is watched from its start, so one that computes and then waits is named itself, not the step before it. */
    step(name) {
      try {
        const before = last;
        const at = read();
        const steps = stepsAt(at, before, name);
        // The alarm itself is open, and is no other call.
        watch(at, { op: "alarm", caller: "alarm", steps, earlierMs: at - (alarm?.at ?? at) }, Math.max(0, open - 1));
        if (alarm !== null) alarm.step = name;
      } catch {
        // Logging never fails the alarm.
      }
    },
    ended(op, caller, began, rowsRead) {
      try {
        const before = last;
        const at = read();
        open = Math.max(0, open - 1);
        const line = { op: OP.test(op) ? op : "other", caller, earlierMs: at - began };
        if (caller === "alarm") line.steps = stepsAt(at, before, null);
        else line.rowsRead = rowsRead;
        if (caller === "alarm") alarm = null;
        watch(at, line, open);
      } catch {
        // Logging never fails a call.
      }
    },
  };
}
