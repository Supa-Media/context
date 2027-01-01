/**
 * The open steps this app tells of: next to do, waiting on a bot, in its check-in, with no inbox (SUPA-542). With
 * `CONTEXT_LIFECYCLE_ROWS = "steps"` they come from each sheet's rows in the row index (`stepsNow.js`); without it, and
 * for a sheet whose rows can't answer for its newest save, from the tables a save writes (`lifecycleAsks.js`). Both are
 * kept at every save, so turning it on or off changes only which is read.
 *
 * Every answer is rows as `ws_lifecycle_asks` and `ws_lifecycle_unknown` hold them.
 */

import { LIFECYCLE_THREAD } from "./ownSteps.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** What the next save of a sheet needs of an ask besides who and since when, as `workspaceStore/lastAsked.js` keeps it, and back. */
export const saidOf = ({ state, roles, due }) => JSON.stringify([state, roles, due ?? null]);
export const lastAsks = (db, noteId) =>
  db.lastAsked().of(noteId, LIFECYCLE_THREAD).map(({ thread, bot, since, said }) => {
    const [state, roles, due] = JSON.parse(said);
    return { step: thread.slice(LIFECYCLE_THREAD.length), bot, since, state, roles, due };
  });

/** Without `steps`, the tables alone. @param {{db: any, rows?: any, steps?: any, on?: () => boolean, behind?: (noteId: string) => boolean}} deps `behind`: whether the table is newer than what is kept beside it (`sheetsRead.js`). */
export function stepsAnswered({ db, rows, steps = null, on = () => false, behind = () => false }) {
  const kept = (noteId) => all(db.exec("SELECT * FROM ws_lifecycle_asks WHERE note_id = ? ORDER BY step, bot", noteId));
  const of = (noteId) => (on() ? steps.asks(noteId) : null) ?? kept(noteId);
  const at = (path) => {
    const noteId = on() ? rows.byPath?.(path)?.noteId : null;
    return typeof noteId === "string" ? steps.asks(noteId) : null;
  };
  // Read from sheets kept as they are now, so an old copy never wakes anybody.
  const waitingKept = (only, noteId = null) => all(db.exec(
    `SELECT DISTINCT q.bot FROM ws_bot_asks q
     JOIN ws_rows r ON r.note_id = q.note_id AND r.kind = 'file' AND r.gone = 0
     JOIN ws_lifecycle_files f ON f.note_id = q.note_id AND f.etag IS r.etag
     JOIN ws_lifecycle_asks l ON l.note_id = q.note_id AND l.bot = q.bot AND 'lifecycle:' || l.step = q.thread_key
     WHERE q.kind = 'doc' AND (l.state = 'active' OR l.roles = 'waiting')${only === null ? "" : " AND q.bot = ?"}${noteId === null ? "" : " AND q.note_key = ?"}`,
    ...(only === null ? [] : [only]),
    ...(noteId === null ? [] : [noteId]),
  )).map(({ bot }) => bot);

  return {
    /** The asks of the sheet `noteId`, by step and bot. */
    of,
    /** What the sheet `noteId` asked at its last save, `{step, bot, since, state, roles, due}`; the table's where that isn't kept yet, or is older. */
    last(noteId) {
      const asks = on() && !behind(noteId) ? lastAsks(db, noteId) : [];
      return asks.length > 0 ? asks : kept(noteId);
    },
    /** The bots with a step in their queue that waits on them now, or only `only`. */
    waiting(only = null) {
      if (!on()) return waitingKept(only);
      const queued = new Map();
      // full-scan-ok: with no bot named, every open doc ask of the queue, as the join over it reads.
      for (const row of all(db.exec(`SELECT bot, note_id, thread_key FROM ws_bot_asks WHERE kind = 'doc' AND note_id IS NOT NULL AND thread_key LIKE 'lifecycle:%'${only === null ? "" : " AND bot = ?"}`, ...(only === null ? [] : [only])))) {
        if (!queued.has(row.note_id)) queued.set(row.note_id, []);
        queued.get(row.note_id).push(row);
      }
      const bots = new Set();
      for (const [noteId, list] of queued) {
        const row = rows.byNoteId?.(noteId);
        if (!row || row.gone === true) continue;
        const asks = steps.asks(noteId);
        if (asks === null) for (const bot of waitingKept(only, noteId)) bots.add(bot);
        else for (const { bot, thread_key: thread } of list) {
          if (asks.some((ask) => ask.bot === bot && `${LIFECYCLE_THREAD}${ask.step}` === thread && (ask.state === "active" || ask.roles === "waiting"))) bots.add(bot);
        }
      }
      return [...bots];
    },
    /** The soonest due open step of the sheet at `path`, `{due, step_name}`, or undefined. */
    nextDue(path) {
      const asks = at(path);
      if (asks === null) return all(db.exec("SELECT due, step_name FROM ws_lifecycle_asks WHERE path = ? AND due IS NOT NULL ORDER BY due LIMIT 1", path))[0];
      return asks.filter((ask) => ask.due !== null).sort((a, b) => a.due - b.due)[0];
    },
    /** The open step of the sheet at `path` that has waited longest, `{step_name, owner}`, or undefined. */
    firstOpen(path) {
      const asks = at(path);
      if (asks === null) return all(db.exec("SELECT step_name, owner FROM ws_lifecycle_asks WHERE path = ? ORDER BY since, step LIMIT 1", path))[0];
      return asks.sort((a, b) => (a.since ?? Number.MAX_VALUE) - (b.since ?? Number.MAX_VALUE))[0];
    },
    /** What a person's ask kept under a step's thread says (`projectAsks.js`), or null where the rows don't answer. */
    request: (row) => (on() ? steps.request(row.note_id, row.thread, row.owed_by) : null),
    /** The names open steps wait on that reach no inbox, by sheet and step, at most 200. */
    unreached() {
      // full-scan-ok: one row a name that reaches no inbox, at most 200.
      if (!on()) return all(db.exec("SELECT * FROM ws_lifecycle_unknown ORDER BY path, step LIMIT 200"));
      return steps.unreached((noteId) => all(db.exec("SELECT * FROM ws_lifecycle_unknown WHERE note_id = ?", noteId))).slice(0, 200);
    },
  };
}
