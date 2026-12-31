/**
 * The asks of finished projects a bot closes on its check-in (SUPA-325; Seyi, 2026-12-24: "Mail about finished projects
 * closes itself and wakes nobody"): the ones waiting on it, or on a position it holds, and the ones it asked. What makes
 * a thread over, and what never does (a person's line, one opened again), is `finishedWork.js`.
 *
 * Read only: `asks/ruleRun.js` closes them behind the answer, through the one close act, signed as that bot.
 */

import { debtorOf, MAX_ASKS } from "../askCloses.js";
import { mailReader } from "../mailRows/reader.js";
import { MAIL_ROW_TABLES as T } from "../mailRows/schema.js";
import { all } from "../mailRows/walk.js";
import { namesOnce } from "../namesOnce.js";
import { obligations } from "../obligations.js";
import { finishedWork } from "./finishedWork.js";
import { askIn } from "./unanswered.js";

/**
 * The most one answer hands over: as many as one close takes. It was 10, so a bot with more was listed the rest again on
 * its next runs (SUPA-459).
 */
export const MAX_FINISHED = MAX_ASKS;

const WAITED_ON = { table: T.threads, column: "waiting_on", index: "ws_mail_threads_waits", where: "state = 'waiting'" };
const ROW = "id, note_id, topic, opened_by, waiting_on, since, last_at";
const LIVE = "state = 'waiting' AND waiting_on IS NOT NULL AND archived IS NULL";
/** The waiting threads under these names, and those this bot opened, each once, the oldest first. */
const ITS_WAITS = `SELECT ${ROW} FROM ${T.threads} INDEXED BY ws_mail_threads_waits WHERE ${LIVE} AND waiting_on IN (SELECT value FROM json_each(?))
  UNION SELECT ${ROW} FROM ${T.threads} INDEXED BY ws_mail_threads_asked WHERE ${LIVE} AND opened_by = ? ORDER BY last_at, id`;

/** `[{ ask, projects }]`, oldest first: each ask's id as the Asks list gives it, and the finished projects it was about. */
export function finishedAsks(store, bot, judge) {
  if (!store?.mailRows || !store.sql || !judge) return [];
  const { sql } = store;
  obligations(sql);
  const reader = mailReader(store, { helper: bot }, judge);
  const over = finishedWork(store, (path) => judge.sees({ path }), { withdraw: true });
  const found = [];
  const pulls = [];
  // Only its own rows: the ones it asked, and the ones under a name that is this bot now.
  const owes = new Map(namesOnce(sql, WAITED_ON).map((name) => [name, debtorOf(sql, reader, name)]));
  const mine = [...owes].filter(([, owed]) => owed.by === bot).map(([name]) => name);
  for (const thread of all(sql.exec(ITS_WAITS, JSON.stringify(mine), bot))) {
    const owed = owes.get(thread.waiting_on);
    const path = store.rows.byNoteId(thread.note_id)?.path ?? null;
    if (path === null || !judge.sees({ path })) continue;
    const projects = over(thread.id, thread);
    const ask = projects === null ? null : askIn(sql, thread, { account: owed.by, seat: owed.position });
    if (ask === null) continue;
    const candidates = projects.pulls?.length ? pulls : found;
    candidates.push(Array.isArray(projects) ? { ask, projects } : { ask, withdrawal: projects });
    if (found.length >= MAX_FINISHED) break;
  }
  // Rotate PR checks so old open PRs cannot starve newer ones.
  if (pulls.length && found.length < MAX_FINISHED) {
    const offset = (Math.floor(Date.now() / 60000) * 10) % pulls.length;
    found.push(...pulls.slice(offset).concat(pulls.slice(0, offset)).slice(0, Math.min(10, MAX_FINISHED - found.length)));
  }
  return found;
}
