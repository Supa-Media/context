/**
 * The clock the workspace object keeps for routines: an area's, an organization position's, or another app's. Which notes are
 * routines, who holds the folder and what they may spend there is each source's to say (`sources`, below); when to send, to
 * send once, and how it went are here, because one alarm and one record serve them all. An area's routines and its bot's
 * weekly budget there
 * (`docs/decisions/app-and-console/area-routines.md`, decided by the owner, 2026-11-25: "routines should be able to be
 * defined for an area", and "if I attach a grokbot I can define how much of my weekly usage it can use").
 *
 * Before this, a job for an area's bot was a line in its mail, and it ran only if the bot set up a routine of its own
 * (Grok Bot asked for a yes before it would). Now the job is a note in the area, `<area>/routines/<how often>/<name>.md`
 * (`packages/shared/src/areaRoutines.cjs`), and this object keeps the clock:
 *
 *   - **The list.** After a note under the Areas folder changes, or the tree moves, the list is marked stale, and the
 *     next alarm rebuilds it from the rows and the notes' text here: each routine's next time, from its folder and its
 *     front matter, in the same format Tex's routines use. Its last run and outcome are kept by path.
 *   - **A run.** When one is due, the bot that holds its area (its bot owner, or a person owner's one delegate, as
 *     area mail reaches it: `botMail.js` `botOfArea`; a position's, whoever is in the seat) is told through the control plane, like mail: a signed call to
 *     its webhook naming the area and the routine note, never the note's words. The bot reads it at its own
 *     clearance and answers in the routine's own note. A bot that checks its mail itself finds it in `orient`.
 *   - **Who is sent work.** The bot an area names. Its card may give a cap for an area (`works_in:`); an area with no
 *     number there has no cap (the owner, 2026-11-27).
 *   - **The budget.** A bot says on each answer how much of its week the work took (`[used N%]`, `mail.cjs`); Bots' half
 *     (`botWork.js`) adds those up per bot, area and week. Once an area's share is spent, its routines and its mail pings are
 *     held until Monday: the mail still lands, nothing is lost, and the outcome says "held".
 *
 * What it keeps: paths, times and outcomes. Never a routine's words or a message. It names no app: `routinesWatch.js` hands it
 * its sources and joins it to Bots' half.
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";

const { MAX_AREA_ROUTINES, areaRoutineNext } = areaRoutines;

const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
const SCHEMA =
  "CREATE TABLE IF NOT EXISTS ws_area_routines (path TEXT PRIMARY KEY, note_id TEXT, area TEXT NOT NULL, next_at INTEGER, last_at INTEGER, last_outcome TEXT, last_bot TEXT, answered_at INTEGER, problem TEXT, seen_at INTEGER)";
/** Rebuilt at least this often even when nothing said it changed: a safety net, as the routine scan's six hours. */
const RESCAN_MS = 6 * 60 * 60 * 1000;
/** Run now sends a routine at most once a minute: a second press, or a second person, is told it just went. */
const RUN_NOW_GAP_MS = 60 * 1000;
/**
 * A bot is sent one routine at a time (Dev, 2026-11-27: "diagnose and debug the entire improvement loop"): a bot
 * woken for four routines at once answered one. The next waits until it answers, or this long.
 */
const ONE_AT_A_TIME_MS = 20 * 60 * 1000;
/** A routine queued behind its bot's last one is tried again this soon. */
const QUEUED_RETRY_MS = 2 * 60 * 1000;
/** A routine sent and not answered in its own place for this long is missed, never shown as waiting forever. */
export const ROUTINE_MISSED_MS = 60 * 60 * 1000;
/** Outcomes a run may record. "failed" is also a send whose webhook didn't take it: nothing woke the bot. */
export const ROUTINE_OUTCOMES = Object.freeze(["sent", "held", "no_bot", "failed"]);

/** Where a routine's answer is looked for counts lines after its send, on a routine sent (or one nothing woke for). */
const ANSWERABLE = "last_outcome IN ('sent', 'failed') AND last_at <= ? AND answered_at IS NULL";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The webhook's reply columns, added to a table made before them (`rows.js` `addOwnershipColumns`). */
function addDeliveryColumns(sql) {
  const have = new Set(all(sql.exec("SELECT name FROM pragma_table_info('ws_area_routines')")).map((column) => column.name));
  if (!have.has("delivered_status")) sql.exec("ALTER TABLE ws_area_routines ADD COLUMN delivered_status INTEGER");
  if (!have.has("delivered_at")) sql.exec("ALTER TABLE ws_area_routines ADD COLUMN delivered_at INTEGER");
}

function propsOf(json) {
  try {
    return JSON.parse(json ?? "null")?.properties ?? {};
  } catch {
    return {};
  }
}

/**
 * The routines over the object's SQL. `tell(message)` hands a due routine to the control plane,
 * `{type: "routine", bot, area, note, from}`; `arm()` re-arms the object's one alarm. The rest is handed in, never imported:
 *
 *   - `work`, Bots' half (`botWork.js`): a bot's use of its week and the list it checks;
 *   - `sources`, whose routines these are, asked in order, the first that answers winning: Organization's positions
 *     (`positionRoutines.js`), then each app's (`apps/bindings/routines.js`). With none, nothing is sent. Each has
 *     `root()`, the folder its routines are under, or null for none now;
 *     `covers(path)`, whether a change at `path` may change its list;
 *     `routineOf(path)`, `{area, folder, name, cadence}` when the note is one of its routines, else null;
 *     `owns(folder)`, whether who holds `folder` is its to say;
 *     `holderOf(props, said, folder)`, `{bot, name, cap}` from the folder's `about.md` (its facts' JSON, and the properties
 *     in it): the bot, its mail name, and its share of its week there, null for no cap. Null when no bot holds it;
 *     `rescans()`, whether its folder is looked through again every few hours with nothing waiting;
 *     and, for an app a workspace can turn off, `app`, its id, `isOn()`, and `onSince()`, when it was last turned on, or 0.
 *     While it is off its routines are kept with their last run and none is sent; on again, none that fell due meanwhile is.
 *
 * @param {any} sql
 * @param {{rows: any, objects: any, facts: any, tell: (message: object) => any, work: any, sources: any[], arm: () => void, defer: (work: () => void) => void, now: () => number}} deps
 */
export function routineClock(sql, { rows, objects, facts, tell, work, sources, arm, defer, now }) {
  sql.exec(SCHEMA);
  addDeliveryColumns(sql);
  const pending = new Set();
  let scheduled = false;

  const meta = (key) => all(sql.exec("SELECT v FROM ws_area_meta WHERE k = ?", key))[0]?.v ?? null;
  const setMeta = (key, value) => sql.exec("INSERT INTO ws_area_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", key, String(value));
  const textOf = (noteId) => {
    const object = noteId ? objects.get(`notes/${noteId}.md`) : null;
    return object?.body ? new TextDecoder().decode(object.body) : null;
  };
  const propsAt = (path) => facts.props({ paths: [path] }, () => true).props?.[0] ?? null;
  /** The routine a note is, by whichever source knows it: the one place a path is read as one. */
  const routineAt = (path) => {
    for (const source of sources) {
      const routine = source.routineOf(path);
      if (routine !== null) return routine;
    }
    return null;
  };
  /** Whose routine the note at `path` is, or null. */
  const sourceAt = (path) => sources.find((source) => source.routineOf(path) !== null) ?? null;
  const isOn = (source) => source?.isOn?.() !== false;
  const underRoutineRoots = (path) => sources.some((source) => source.covers(path));
  function markStale() {
    setMeta("stale", "1");
  }

  /** The bot a folder sends work to and how much of its week it may spend there: `{bot, name, cap, used}` or null. */
  function budget(area, at = now()) {
    const about = propsAt(`${area}/about.md`);
    if (!about || about.sealed) return null;
    const holder = sources.find((source) => source.owns(area))?.holderOf(about.props, propsOf(about.props), area) ?? null;
    return holder === null ? null : { ...holder, used: work.usedAt(holder.name, area, at) };
  }

  /** Whether work for `area`'s bot goes out now: false once its share of the week is spent. */
  function spent(found) {
    return found !== null && typeof found.cap === "number" && found.used >= found.cap;
  }

  /** Rebuild the list from the rows and the notes' text, keeping each path's last run. */
  function scan(at) {
    const kept = new Map(all(sql.exec("SELECT * FROM ws_area_routines")).map((row) => [row.path, row]));
    const seen = new Set();
    for (const under of sources.map((source) => source.root()).filter((root) => root !== null)) {
      for (const row of rows.filesUnder(`${under}/`)) {
        if (seen.size >= MAX_AREA_ROUTINES) break;
        if (!row.path.includes("/routines/") || seen.has(row.path)) continue;
        const routine = routineAt(row.path);
        if (routine === null) continue;
        seen.add(row.path);
        // Its next time after its last run (or after it was first seen): a run that came due while nothing woke the
        // object still goes out, once, and a new routine never runs for a time before it existed.
        const before = kept.get(row.path);
        // One whose app was off meanwhile starts from when it was turned on again.
        const source = sourceAt(row.path);
        const since = before ? Math.max(before.last_at ?? before.seen_at ?? at, source?.onSince?.() ?? 0) : at;
        const next = areaRoutineNext(routine, textOf(row.noteId), since);
        sql.exec(
          "INSERT INTO ws_area_routines (path, note_id, area, next_at, problem, seen_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET note_id = excluded.note_id, area = excluded.area, next_at = excluded.next_at, problem = excluded.problem",
          row.path,
          row.noteId ?? null,
          routine.area,
          isOn(source) ? next.at : null,
          next.problems.length > 0 ? next.problems.join(" ").slice(0, 500) : null,
          at,
        );
      }
    }
    for (const path of kept.keys()) if (!seen.has(path)) sql.exec("DELETE FROM ws_area_routines WHERE path = ?", path);
    work.dropOldUse(at);
    setMeta("stale", "0");
    setMeta("scanned", at);
  }

  /**
   * One routine sent to its area's bot, as the clock sends it: never past its spent share. The
   * webhook's reply is kept when it comes (`delivered`): a send nothing took is "failed", not a quiet "sent".
   */
  function send(row, at, found = budget(row.area, at)) {
    if (found === null) return { found, outcome: "no_bot" };
    if (spent(found)) return { found, outcome: "held" };
    // Kept for a bot that checks in, whether or not a webhook takes it.
    work.inbox.add({ bot: found.name, noteId: row.note_id ?? null, note: row.path, kind: "routine", area: row.area, from: "context", at });
    try {
      const reply = tell({ type: "routine", bot: found.name, area: row.area, note: row.path, from: "context" });
      if (typeof reply?.then === "function") reply.then((result) => delivered(row.path, at, result)).catch(() => delivered(row.path, at, null));
      return { found, outcome: "sent" };
    } catch {
      return { found, outcome: "failed" };
    }
  }

  /** A send out of turn, kept as the routine's last one; its next time is left as it was. */
  function sent(path, at, outcome, found) {
    sql.exec("UPDATE ws_area_routines SET last_at = ?, last_outcome = ?, last_bot = ?, answered_at = NULL, delivered_status = NULL, delivered_at = NULL WHERE path = ?", at, outcome, found?.name ?? null, path);
  }

  /** The webhook's reply to the send at `at`: its status, and "failed" when it didn't take the routine. */
  function delivered(path, at, result) {
    const status = Number.isInteger(result?.status) ? result.status : 0;
    const ok = result?.ok === true;
    sql.exec(
      "UPDATE ws_area_routines SET delivered_status = ?, delivered_at = ?, last_outcome = CASE WHEN ? THEN last_outcome ELSE 'failed' END WHERE path = ? AND last_at = ?",
      status,
      now(),
      ok ? 1 : 0,
      path,
      at,
    );
  }

  /** Whether `name` is working on a routine it was sent: sent, taken by its webhook (or not yet known), unanswered, recent. */
  function busy(name, at) {
    return all(sql.exec(`SELECT 1 AS busy FROM ws_area_routines WHERE last_bot = ? AND last_outcome = 'sent' AND answered_at IS NULL AND last_at > ? LIMIT 1`, name, at - ONE_AT_A_TIME_MS)).length > 0;
  }

  function due(at) {
    const stale = meta("stale") !== "0" || at - Number(meta("scanned") ?? 0) >= RESCAN_MS;
    if (stale) scan(at);
  }

  function drain() {
    scheduled = false;
    const ids = [...pending];
    pending.clear();
    let changed = false;
    for (const noteId of ids) {
      const path = rows.byNoteId(noteId)?.path;
      if (typeof path === "string" && underRoutineRoots(path) && !work.isMailNote(path)) changed = true;
    }
    if (changed) {
      markStale();
      arm();
    }
  }

  return {
    noted(key, change) {
      const match = typeof key === "string" ? NOTE_KEY.exec(key) : null;
      if (match === null || change?.changed !== true) return;
      pending.add(match[1]);
      if (!scheduled) {
        scheduled = true;
        defer(() => {
          try {
            drain();
          } catch {
            // A routine's clock never fails a save; the six-hourly rebuild catches up.
          }
        });
      }
    },
    /** A move, a rename or a trash in the tree under the Areas folder (`paths: null` is anywhere): the next alarm rebuilds the list. */
    treeChanged(change) {
      const paths = Array.isArray(change?.paths) ? change.paths : null;
      if (paths !== null && !paths.some((path) => typeof path === "string" && underRoutineRoots(path))) return;
      markStale();
    },
    /** An app was turned on or off here: the next alarm rebuilds the list. */
    switched() {
      markStale();
      arm();
    },
    /**
     * How many routines would stop if each app were turned off, `{<app>: n}`, of those `sees` may read: the ones a bot is
     * waiting to be sent, on a time or an event. A paused one, one with a problem and one no bot holds are stopped already.
     */
    stops(sees, at = now()) {
      due(at);
      const found = {};
      // full-scan-ok: one row a routine, capped at MAX_AREA_ROUTINES, read when the Apps page asks before turning one off.
      for (const row of all(sql.exec("SELECT path, note_id, area, next_at FROM ws_area_routines ORDER BY path"))) {
        const source = sourceAt(row.path);
        if (source?.app === undefined || !isOn(source) || !sees(row.path)) continue;
        if (row.next_at === null) {
          const { problems, settings } = areaRoutineNext(routineAt(row.path), textOf(row.note_id), at);
          if (!routineAt(row.path)?.cadence?.event || problems.length > 0 || settings?.paused === true) continue;
        }
        if (budget(row.area, at) !== null) found[source.app] = (found[source.app] ?? 0) + 1;
      }
      return found;
    },
    /** Whether the list is to be rebuilt at the next alarm. */
    stale: () => meta("stale") === "1",
    /** When the alarm should next run for these routines, or null when nothing is waiting. */
    wake() {
      const next = all(sql.exec("SELECT MIN(next_at) AS at FROM ws_area_routines WHERE next_at IS NOT NULL"))[0]?.at;
      // No folder to look through again and no routine waiting. A new position routine marks the list stale.
      if (next === null && !sources.some((source) => source.rescans())) return null;
      const rescan = Number(meta("scanned") ?? 0) + RESCAN_MS;
      return typeof next === "number" ? Math.min(next, rescan) : rescan;
    },
    /** Every routine due now, each sent once; then the next time of each. */
    run(at) {
      due(at);
      const outcomes = [];
      for (const row of all(sql.exec("SELECT * FROM ws_area_routines WHERE next_at IS NOT NULL AND next_at <= ? ORDER BY next_at", at))) {
        // Off without this having been told, as when an app comes to start off: the next look at the list agrees.
        if (!isOn(sourceAt(row.path))) {
          sql.exec("UPDATE ws_area_routines SET next_at = NULL WHERE path = ?", row.path);
          continue;
        }
        const holder = budget(row.area, at);
        // One at a time: a bot still on its last routine gets this one once it answers, or after twenty minutes.
        if (holder !== null && !spent(holder) && busy(holder.name, at)) {
          sql.exec("UPDATE ws_area_routines SET next_at = ? WHERE path = ?", at + QUEUED_RETRY_MS, row.path);
          outcomes.push({ path: row.path, outcome: "queued" });
          continue;
        }
        const { found, outcome } = send(row, at, holder);
        // The next time strictly after now: an object asleep through several runs sends one, never a backlog.
        const next = areaRoutineNext(routineAt(row.path), textOf(row.note_id), at);
        sql.exec(
          "UPDATE ws_area_routines SET last_at = ?, last_outcome = ?, last_bot = ?, answered_at = NULL, delivered_status = NULL, delivered_at = NULL, next_at = ? WHERE path = ?",
          at,
          outcome,
          found?.name ?? null,
          next.at,
          row.path,
        );
        outcomes.push({ path: row.path, outcome });
      }
      return outcomes;
    },
    /**
     * One routine sent now, out of turn, as the clock would send it (Dev, 2026-11-27: "add the run now button for every
     * routine"): the same bot, list and share, so Run now never sends past a cap. Its next time is left as it was.
     * `{outcome}`, or `{outcome: null}` for a path that is no routine here (paused and broken ones included: they
     * have no next time to run out of turn from), or `{outcome: "recent"}` when it was sent in the last minute: a
     * second press, or a second person, never sends the same job twice in a row.
     */
    runNow(path, at = now()) {
      due(at);
      const row = all(sql.exec("SELECT * FROM ws_area_routines WHERE path = ?", path))[0];
      if (row === undefined || row.next_at === null || row.next_at === undefined) return { outcome: null };
      if (row.last_outcome === "sent" && row.last_at != null && at - Number(row.last_at) < RUN_NOW_GAP_MS) return { outcome: "recent" };
      const { found, outcome } = send(row, at);
      sent(row.path, at, outcome, found);
      return { outcome };
    },
    /**
     * Something a routine can wait for happened (`routines/when-server-down/`, `ROUTINE_EVENTS`): each routine that waits
     * for it is sent now, to whoever holds its seat or area. A paused one, or one that can't be read, stays as it is.
     * Never put behind the routine its bot is on: word that the server is down does not wait twenty minutes.
     */
    happened(event, at = now()) {
      due(at);
      const outcomes = [];
      // full-scan-ok: one row a routine, capped at MAX_AREA_ROUTINES, read when the server stops or is back.
      for (const row of all(sql.exec("SELECT * FROM ws_area_routines WHERE path LIKE '%/routines/when-%' ORDER BY path"))) {
        const routine = routineAt(row.path);
        if (routine?.cadence?.event !== event || !isOn(sourceAt(row.path))) continue;
        const { problems, settings } = areaRoutineNext(routine, textOf(row.note_id), at);
        if (problems.length > 0 || settings?.paused === true) continue;
        const { found, outcome } = send(row, at);
        sent(row.path, at, outcome, found);
        outcomes.push({ path: row.path, outcome });
      }
      return outcomes;
    },
    budget,
    spent,
    /** A bot's line answered its routine: the one at `path`, or whichever it was sent for `area` (`botWork.js` `recordMail`). */
    answered: {
      routine: (path, name, at) => void sql.exec(`UPDATE ws_area_routines SET answered_at = ? WHERE path = ? AND last_bot = ? AND ${ANSWERABLE}`, at, path, name, at),
      area: (area, name, at) => void sql.exec(`UPDATE ws_area_routines SET answered_at = ? WHERE area = ? AND last_bot = ? AND ${ANSWERABLE}`, at, area, name, at),
    },
    /** The area a routine note at `path` belongs to, or null for a path that is no area's routine. */
    areaOfRoutine(path) {
      return all(sql.exec("SELECT area FROM ws_area_routines WHERE path = ?", path))[0]?.area ?? null;
    },
    /** Each routine as a reader is shown it, judged path by path with `sees`: paths, times and outcomes only. */
    state(sees, at) {
      return all(sql.exec("SELECT path, area, next_at, last_at, last_outcome, last_bot, answered_at, delivered_status, problem FROM ws_area_routines ORDER BY path"))
        .filter((row) => sees(row.path))
        .map((row) => ({
          path: row.path,
          area: row.area,
          nextAt: row.next_at ?? null,
          lastAt: row.last_at ?? null,
          outcome: row.last_outcome ?? null,
          bot: row.last_bot ?? null,
          answeredAt: row.answered_at ?? null,
          // The webhook's status for the last send (0: no webhook took it), and whether its answer is overdue.
          deliveredStatus: row.delivered_status ?? null,
          // Areas take no mail (2026-12-16): a routine is answered in its own note.
          answerIn: row.path,
          missed: row.last_outcome === "sent" && row.answered_at == null && row.last_at != null && at - Number(row.last_at) > ROUTINE_MISSED_MS,
          ...(row.problem ? { problem: row.problem } : {}),
        }));
    },
  };
}
