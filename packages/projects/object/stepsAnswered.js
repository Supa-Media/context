/**
 * The open steps this app tells of: next to do, waiting on a bot, in its check-in, with no inbox (SUPA-542). With
 * `CONTEXT_LIFECYCLE_ROWS = "steps"` they come from each sheet's rows in the row index (`stepsNow.js`), and for a sheet
 * whose rows can't answer for its newest save, from whom it asked at the last save that was read, which Context keeps
 * (`workspaceStore/lastAsked.js`); without it, from the tables a save writes (`lifecycleAsks.js`). All are kept at
 * every save, so turning it on or off changes only which is read.
 *
 * Every answer is rows as `ws_lifecycle_asks` and `ws_lifecycle_unknown` hold them.
 */

import { LIFECYCLE_THREAD, lifecycleRequest } from "./ownSteps.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * What is kept of an ask besides who and since when (`workspaceStore/lastAsked.js`), and back: what the next save needs,
 * then what its line says while the sheet's rows can't. One kept before the second half was is `brief`, with a step's ID for its name.
 */
export const saidOf = ({ state, roles, due, step_name: name, owner, via, step_assigned: assigned, expects }) => JSON.stringify([state, roles, due ?? null, name, owner, via, assigned, expects ?? null]);
export const lastAsks = (db, noteId) =>
  db.lastAsked().of(noteId, LIFECYCLE_THREAD).map(({ thread, bot, since, said }) => {
    const step = thread.slice(LIFECYCLE_THREAD.length);
    const kept = JSON.parse(said);
    const [state, roles, due, name = step, owner = "", via = "", assigned = 0, expects = null] = kept;
    return { step, bot, since, state, roles, due, step_name: name, owner, via, step_assigned: assigned, expects, brief: kept.length === 3 };
  });
/** What each open step asks a person is kept beside those, under a key of its own: `{thread, person, topic, expects}`, `topic` the step's name. */
const REQUESTS = "lifecycle-request:";
export const lastRequests = (db, noteId) =>
  db.lastAsked().of(noteId, REQUESTS).map(({ thread, bot, said }) => {
    const [topic, expects] = JSON.parse(said);
    return { thread: `${LIFECYCLE_THREAD}${thread.slice(REQUESTS.length)}`, person: bot, topic, expects };
  });
export const keepRequests = (db, noteId, requests) =>
  db.lastAsked().keep(noteId, REQUESTS, requests.map(({ thread, person, topic, expects }) => ({ thread: `${REQUESTS}${thread.slice(LIFECYCLE_THREAD.length)}`, bot: person, since: 0, said: JSON.stringify([topic, expects]) })));

/**
 * Without `steps`, the tables alone. `behind`: whether the table is newer than what is kept beside it, `read`: which save of a sheet was read (`sheetsRead.js`).
 * @param {{db: any, rows?: any, steps?: any, on?: () => boolean, behind?: (noteId: string) => boolean, read?: (noteId: string) => {etag: string | null} | undefined}} deps
 */
export function stepsAnswered({ db, rows, steps = null, on = () => false, behind = () => false, read = () => undefined }) {
  const kept = (noteId) => all(db.exec("SELECT * FROM ws_lifecycle_asks WHERE note_id = ? ORDER BY step, bot", noteId));
  /** What the sheet `noteId` asked at its last save; the table's where that isn't kept yet, is brief, or is older. */
  const last = (noteId) => {
    const asks = on() && !behind(noteId) ? lastAsks(db, noteId) : [];
    if (asks.length > 0 && !asks.some(({ brief }) => brief)) return asks;
    const tabled = kept(noteId);
    return tabled.length > 0 ? tabled : asks;
  };
  const of = (noteId) => {
    if (!on()) return kept(noteId);
    const asks = steps.asks(noteId);
    if (asks !== null) return asks;
    const path = rows.byNoteId?.(noteId)?.path ?? "";
    const project = steps.project(path);
    return last(noteId).map((ask) => ({ ...steps.words(noteId, ask.step), ...ask, note_id: noteId, path, project }));
  };
  /** The asks of the sheet at `path`, or null where the tables answer. */
  const at = (path) => {
    if (!on()) return null;
    const noteId = rows.byPath?.(path)?.noteId;
    return typeof noteId === "string" ? of(noteId) : [];
  };
  // Read from sheets kept as they are now, so an old copy never wakes anybody.
  const waitingKept = (only) => all(db.exec(
    `SELECT DISTINCT q.bot FROM ws_bot_asks q
     JOIN ws_rows r ON r.note_id = q.note_id AND r.kind = 'file' AND r.gone = 0
     JOIN ws_lifecycle_files f ON f.note_id = q.note_id AND f.etag IS r.etag
     JOIN ws_lifecycle_asks l ON l.note_id = q.note_id AND l.bot = q.bot AND 'lifecycle:' || l.step = q.thread_key
     WHERE q.kind = 'doc' AND (l.state = 'active' OR l.roles = 'waiting')${only === null ? "" : " AND q.bot = ?"}`,
    ...(only === null ? [] : [only]),
  )).map(({ bot }) => bot);

  return {
    /** The asks of the sheet `noteId`, by step and bot. */
    of,
    last,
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
        // A save that wasn't read yet wakes nobody by the one before.
        const asks = steps.asks(noteId) ?? (read(noteId)?.etag === row.etag ? last(noteId) : []);
        for (const { bot, thread_key: thread } of list) {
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
    /** What a person's ask kept under a step's thread says (`projectAsks.js`), or null. Where the rows can't, its step's name and what kind of answer it asks. */
    request(row) {
      if (!on()) return lifecycleRequest(db, row);
      return steps.request(row.note_id, row.thread, row.owed_by) ?? lastRequests(db, row.note_id).find((each) => each.thread === row.thread && each.person === row.owed_by) ?? lifecycleRequest(db, row);
    },
    /** The names open steps wait on that reach no inbox, by sheet and step, at most 200. */
    unreached() {
      // full-scan-ok: one row a name that reaches no inbox, at most 200.
      if (!on()) return all(db.exec("SELECT * FROM ws_lifecycle_unknown ORDER BY path, step LIMIT 200"));
      return steps.unreached().slice(0, 200);
    },
  };
}
