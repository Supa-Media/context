/**
 * One list of when each background job is next due, for the workspace object's one alarm (Dev2, 2026-12-16:
 * `projects/one-alarm-scheduler` in @supa).
 *
 * A Durable Object has one alarm, and ten jobs share it. Before this list, every arm asked every job "when are you
 * next due?", and every alarm ran every job's step whether it was due or not. On @supa that was the alarm firing about
 * every 10 seconds and reading the workspace again each time (2026-12-16: about 76% of the object's row reads).
 *
 * Now each job's next time is kept in `ws_due`, one row a kind, and asked again only when that job says its work
 * changed (`touch`), after it ran (`ran`), or when its answer is older than `RECHECK_MS` (the safety net for a change
 * nothing announced). The alarm is armed from the earliest row, and a step runs only when its kind is due.
 *
 * Two kinds are cheap and asked every time (`always`): their answer is a count or a time held in memory. A kind with
 * a `gap` never runs again sooner than that after it last ran, so a stream of saves that marks it stale ("run now")
 * is taken together instead of waking the alarm for every one.
 *
 * Pure over a `sql` with the Durable Object's shape (`exec(query, ...binds)` returning a cursor with `toArray()`), so
 * the Node tests run it against `node:sqlite`.
 */

/** How old a job's answer may get before it is asked again, even if nothing said its work changed. */
export const RECHECK_MS = 5 * 60 * 1000;

const SCHEMA = [`CREATE TABLE IF NOT EXISTS ws_due (kind TEXT PRIMARY KEY, at INTEGER)`];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : [...(cursor ?? [])]);
const asTime = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/**
 * @param {{exec: Function}} sql the object's SQL
 * @param {{now?: () => number, kinds: Record<string, {wake: () => (number|null), always?: boolean, gap?: number}>}} options
 *   `kinds` maps each job to its own wake; a wake that throws counts as "not due".
 */
export function dueTimes(sql, { now = Date.now, kinds }) {
  for (const statement of SCHEMA) sql.exec(statement);
  // When each kind was last asked, and last ran: in memory, so a restarted object asks every kind once again.
  const asked = new Map();
  const lastRan = new Map();
  const held = new Map(all(sql.exec("SELECT kind, at FROM ws_due")).map((row) => [row.kind, asTime(row.at)]));

  const store = (kind, at) => {
    if (held.has(kind) && held.get(kind) === at) return;
    held.set(kind, at);
    sql.exec("INSERT INTO ws_due (kind, at) VALUES (?, ?) ON CONFLICT(kind) DO UPDATE SET at = excluded.at", kind, at);
  };

  const ask = (kind, at) => {
    const job = kinds[kind];
    let next = null;
    try {
      next = asTime(job.wake());
    } catch {
      next = null;
    }
    const gap = Number(job.gap ?? 0);
    const ran = lastRan.get(kind);
    if (next !== null && gap > 0 && typeof ran === "number" && next < ran + gap) next = ran + gap;
    asked.set(kind, at);
    store(kind, next);
    return next;
  };

  /** A kind's next time, asked again only when its answer is stale. */
  const dueOf = (kind, at = now()) => {
    if (!(kind in kinds)) return null;
    const when = asked.get(kind);
    if (kinds[kind].always === true || when === undefined || at - when >= RECHECK_MS) return ask(kind, at);
    return held.get(kind) ?? null;
  };

  return {
    /** The earliest time any job is due, or null when none is. */
    next(at = now()) {
      let earliest = null;
      for (const kind of Object.keys(kinds)) {
        const due = dueOf(kind, at);
        if (due !== null && (earliest === null || due < earliest)) earliest = due;
      }
      return earliest;
    },
    /** Whether `kind` is due now. */
    isDue(kind, at = now()) {
      const due = dueOf(kind, at);
      return due !== null && due <= at;
    },
    /** `kind`'s work changed: ask it again on the next look. */
    touch(kind) {
      asked.delete(kind);
    },
    /** `kind` just ran: remember when, and ask it for its next time. */
    ran(kind, at = now()) {
      if (!(kind in kinds)) return;
      lastRan.set(kind, at);
      ask(kind, at);
    },
    /** Every kind's held time, for tests and the operator's readout. */
    held: () => Object.fromEntries(Object.keys(kinds).map((kind) => [kind, held.get(kind) ?? null])),
  };
}
