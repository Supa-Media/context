/**
 * The mail threads that wait on the reader, their directs or their team (SUPA-292), for Asks: the ones whose own page says
 * "Waiting on you". The obligations ledger holds only some of them: it never opened one for a line sent by handle, for a
 * position with no assistant to route it, or from before it was kept (Seyi, 2026-12-22: "its like we arent showing the
 * full list of asks").
 *
 * A wait that ended by itself (`closes_at`) is out, as it is in the list of threads, and so is a thread the reader may
 * not see.
 */

import { MAIL_ROW_TABLES as T } from "./schema.js";
import { all } from "./walk.js";

/** Every name a line may give the positions the reader holds or oversees, and the reader, as `{ section, seat }`. */
function waiters(reader) {
  const names = new Map();
  const add = (name, waiter) => {
    if (name.startsWith("@")) return void (names.has(name) || names.set(name, waiter));
    for (const form of [name, `role:${name}`]) if (!names.has(form)) names.set(form, waiter);
  };
  for (const form of reader.forms) names.set(form, { section: 0, seat: reader.seatFor(reader.idOf(form)) });
  for (const seat of reader.seats) {
    if (!reader.team.has(seat.id)) continue;
    const waiter = { section: reader.directs.has(seat.id) ? 1 : 2, seat };
    for (const name of [seat.id, ...(seat.aliases ?? [])]) add(name, waiter);
    // A bot by its own name, where that names one position; a person by the handles they are known by here.
    if (seat.kind === "human") for (const handle of reader.handlesOf(seat.actor)) add(handle, waiter);
    else if (typeof seat.actor === "string" && reader.seatFor(seat.actor)?.id === seat.id) add(seat.actor, waiter);
  }
  return names;
}

const COLUMNS = `SELECT id, note_id, waiting_on, COALESCE(since, last_at) AS at, archived FROM ${T.threads} INDEXED BY ws_mail_threads_waits WHERE state = 'waiting' AND waiting_on IN (SELECT value FROM json_each(?))`;

/** Each thread waiting now on someone the reader is shown: `[{ id, noteId, waitingOn, at, section, seat }]`. */
export function openWaits(ctx, now) {
  const names = waiters(ctx.reader);
  if (names.size === 0) return [];
  const list = JSON.stringify([...names.keys()]);
  return [...all(ctx.sql.exec(`${COLUMNS} AND closes_at IS NULL`, list)), ...all(ctx.sql.exec(`${COLUMNS} AND closes_at > ?`, list, now))]
    .filter((row) => ctx.sees(row))
    .map((row) => ({ id: row.id, noteId: row.note_id, waitingOn: row.waiting_on, at: row.at, ...names.get(row.waiting_on) }));
}
