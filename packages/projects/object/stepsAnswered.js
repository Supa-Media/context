/**
 * The open steps this app tells of: next to do, waiting on a bot, in its check-in, with no inbox (SUPA-542). They come
 * from each sheet's rows in the row index (`stepsNow.js`), and for a sheet whose rows can't answer for its newest save,
 * from whom it asked at the last save that was read, which Context keeps (`workspaceStore/lastAsked.js`).
 */

import { LIFECYCLE_THREAD } from "./ownSteps.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * What is kept of an ask besides who and since when (`workspaceStore/lastAsked.js`), and back: what the next save needs,
 * then what its line says while the sheet's rows can't. One kept before the second half was is `brief`, with a step's ID for its name: the next save tells it whole.
 */
export const saidOf = ({ state, roles, due, step_name: name, owner, via, step_assigned: assigned, expects }) => JSON.stringify([state, roles, due ?? null, name, owner, via, assigned, expects ?? null]);
export const lastAsks = (db, noteId) =>
  db.lastAsked().of(noteId, LIFECYCLE_THREAD).map(({ thread, bot, since, said }) => {
    const step = thread.slice(LIFECYCLE_THREAD.length);
    const kept = JSON.parse(said);
    const [state, roles, due, name = step, owner = "", via = "", assigned = 0, expects = null] = kept;
    return { step, bot, since, state, roles, due, step_name: name, owner, via, step_assigned: assigned, expects, brief: kept.length === 3 };
  });
/** What a sheet asked at its last save, kept for its next one; `asks` as `askOf` tells them, each with its `since`. */
export const keepAsked = (db, noteId, asks) =>
  db.lastAsked().keep(noteId, LIFECYCLE_THREAD, asks.map((ask) => ({ thread: `${LIFECYCLE_THREAD}${ask.step}`, bot: ask.bot, since: Number(ask.since), said: saidOf(ask) })));
/** What each open step asks a person is kept beside those, under a key of its own: `{thread, person, topic, expects}`, `topic` the step's name. */
const REQUESTS = "lifecycle-request:";
export const lastRequests = (db, noteId) =>
  db.lastAsked().of(noteId, REQUESTS).map(({ thread, bot, said }) => {
    const [topic, expects] = JSON.parse(said);
    return { thread: `${LIFECYCLE_THREAD}${thread.slice(REQUESTS.length)}`, person: bot, topic, expects };
  });
export const keepRequests = (db, noteId, requests) =>
  db.lastAsked().keep(noteId, REQUESTS, requests.map(({ thread, person, topic, expects }) => ({ thread: `${REQUESTS}${thread.slice(LIFECYCLE_THREAD.length)}`, bot: person, since: 0, said: JSON.stringify([topic, expects]) })));

/** What a person's ask kept under a step's thread said at the sheet's last save, `{topic, expects}`, or null. Only call after checking access to the sheet. */
export const lastRequest = (db, row) =>
  row.thread?.startsWith(LIFECYCLE_THREAD) ? lastRequests(db, row.note_id).find((each) => each.thread === row.thread && each.person === row.owed_by) ?? null : null;

/**
 * `steps` is `stepsNow.js`; `read` says which save of a sheet was read (`sheetsRead.js`).
 * @param {{db: any, rows: any, steps: any, read: (noteId: string) => {etag: string | null} | undefined}} deps
 */
export function stepsAnswered({ db, rows, steps, read }) {
  /** What the sheet `noteId` asked at its last save. */
  const last = (noteId) => lastAsks(db, noteId);
  const of = (noteId) => {
    const asks = steps.asks(noteId);
    if (asks !== null) return asks;
    const path = rows.byNoteId?.(noteId)?.path ?? "";
    const project = steps.project(path);
    return last(noteId).map((ask) => ({ ...steps.words(noteId, ask.step), ...ask, note_id: noteId, path, project }));
  };
  /** The asks of the sheet at `path`. */
  const at = (path) => {
    const noteId = rows.byPath?.(path)?.noteId;
    return typeof noteId === "string" ? of(noteId) : [];
  };

  return {
    /** The asks of the sheet `noteId`, by step and bot. */
    of,
    last,
    /** The bots with a step in their queue that waits on them now, or only `only`. Read from sheets kept as they are now, so an old copy never wakes anybody. */
    waiting(only = null) {
      const queued = new Map();
      // full-scan-ok: with no bot named, every open doc ask of the queue.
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
    nextDue: (path) => at(path).filter((ask) => ask.due !== null).sort((a, b) => a.due - b.due)[0],
    /** The open step of the sheet at `path` that has waited longest, `{step_name, owner}`, or undefined. */
    firstOpen: (path) => at(path).sort((a, b) => (a.since ?? Number.MAX_VALUE) - (b.since ?? Number.MAX_VALUE))[0],
    /** What a person's ask kept under a step's thread says (`projectAsks.js`), or null. Where the rows can't, its step's name and what kind of answer it asks. */
    request: (row) => steps.request(row.note_id, row.thread, row.owed_by) ?? lastRequest(db, row),
    /** The names open steps wait on that reach no inbox, by sheet and step, at most 200. */
    unreached: () => steps.unreached().slice(0, 200),
  };
}
