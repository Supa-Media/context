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

/**
 * The ask behind a row of the queue. A row is what its bot was asked at the last save; where the step reaches another now
 * (a person's delegate changed), it still waits on the one who was asked, until a save asks the other. A row handed over
 * (`botHandover.js`) is the ask of the bot it came from, and its new holder's only to see.
 */
function asked(asks, { bot, thread_key: thread, handed_from: from }) {
  const same = asks.filter((ask) => `${LIFECYCLE_THREAD}${ask.step}` === thread);
  return same.find((ask) => ask.bot === bot) ?? ((from ?? null) === null ? same[0] : undefined);
}

/** Without `steps`, the tables alone. @param {{db: any, rows?: any, steps?: any, on?: () => boolean}} deps */
export function stepsAnswered({ db, rows, steps = null, on = () => false }) {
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
    /** What the sheet `noteId` asks `bot`, by step: the ones in its queue, `queued` its rows there. */
    onBot(noteId, bot, queued) {
      const read = on() ? steps.asks(noteId) : null;
      if (read === null) return kept(noteId).filter((ask) => ask.bot === bot && queued.some((row) => row.thread_key === `${LIFECYCLE_THREAD}${ask.step}`));
      return queued.map((row) => asked(read, { ...row, bot })).filter((ask) => ask !== undefined).sort((a, b) => (a.step < b.step ? -1 : 1));
    },
    /** The bots with a step in their queue that waits on them now, or only `only`. */
    waiting(only = null) {
      if (!on()) return waitingKept(only);
      const queued = new Map();
      // full-scan-ok: with no bot named, every open doc ask of the queue, as the join over it reads.
      for (const row of all(db.exec(`SELECT bot, note_id, thread_key, handed_from FROM ws_bot_asks WHERE kind = 'doc' AND note_id IS NOT NULL AND thread_key LIKE 'lifecycle:%'${only === null ? "" : " AND bot = ?"}`, ...(only === null ? [] : [only])))) {
        if (!queued.has(row.note_id)) queued.set(row.note_id, []);
        queued.get(row.note_id).push(row);
      }
      const bots = new Set();
      for (const [noteId, list] of queued) {
        const row = rows.byNoteId?.(noteId);
        if (!row || row.gone === true) continue;
        const asks = steps.asks(noteId);
        if (asks === null) for (const bot of waitingKept(only, noteId)) bots.add(bot);
        else for (const row of list) {
          const ask = asked(asks, row);
          if (ask !== undefined && (ask.state === "active" || ask.roles === "waiting")) bots.add(row.bot);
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
    /** The names open steps wait on that reach no inbox, by sheet and step, at most 200. */
    unreached() {
      // full-scan-ok: one row a name that reaches no inbox, at most 200.
      if (!on()) return all(db.exec("SELECT * FROM ws_lifecycle_unknown ORDER BY path, step LIMIT 200"));
      return steps.unreached((noteId) => all(db.exec("SELECT * FROM ws_lifecycle_unknown WHERE note_id = ?", noteId))).slice(0, 200);
    },
  };
}
