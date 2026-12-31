/**
 * The database as an app in a workspace object is handed it (SUPA-542,
 * `docs/decisions/app-and-console/gateway-app-folders.md`): `exec` for its own statements, and the object's helpers
 * already bound, since those write tables every app shares and remember by the handle they were given. An app never
 * holds the object's own handle and imports no helper that takes one (`test/appFolders.test.mjs`).
 *
 * This keeps a reviewed, bundled app from writing a shared table by mistake. It is no wall against hostile code.
 */

import { appsOff } from "../workspaceStore/appsOff.js";
import { atomicCounters, counterMarks } from "../workspaceStore/atomicCounters.js";
import { darkRelay } from "../workspaceStore/darkRelay.js";
import { hasTable } from "../workspaceStore/hasTable.js";
import { handlesKept } from "../workspaceStore/mailRows/sameChat.js";
import { fourMessagesHere } from "../workspaceStore/mailRows/switch.js";
import { lastAsked } from "../workspaceStore/lastAsked.js";
import { lastRead } from "../workspaceStore/lastRead.js";
import { obligationLog } from "../workspaceStore/obligationLog.js";
import { obligationId, obligations } from "../workspaceStore/obligations.js";
import { positionByIdOrAlias, seatActorAt, seatsFromNotes } from "../workspaceStore/orgChart.js";

const made = new WeakMap();

/** One a database, so what an app remembers by it is remembered once. */
export function appDb(sql) {
  const kept = made.get(sql);
  if (kept !== undefined) return kept;
  const db = Object.freeze({
    exec: (statement, ...values) => sql.exec(statement, ...values),
    /** Whether the object keeps this table yet. */
    has: (table) => hasTable(sql, table),
    /** What people and bots are asked, and its log (`workspaceStore/obligations.js`, `obligationLog.js`). */
    asks: () => obligations(sql),
    /** The id one ask of `owedBy` has there, before or after it is open. */
    askId: obligationId,
    askLog: (options) => obligationLog(sql, options),
    /** Whom a note of the app's asked at its last save (`workspaceStore/lastAsked.js`). */
    lastAsked: () => lastAsked(sql),
    /** Which save of a note the app last read (`workspaceStore/lastRead.js`). */
    lastRead: () => lastRead(sql),
    /** An ask nobody took, told to the manager above (`workspaceStore/darkRelay.js`). */
    relay: (options) => darkRelay(sql, options),
    /** Which apps are on here (`workspaceStore/appsOff.js`). Only the object is told of a switch. */
    switches(options) {
      const { isOn, onSince } = appsOff(sql, options);
      return { isOn, onSince };
    },
    /** Numbers nobody is given twice, and an app's own marks beside them (`workspaceStore/atomicCounters.js`). */
    counters: () => atomicCounters(sql),
    ...counterMarks(sql),
    /** The org chart's seats, the one of `seats` an id or an older name says, and who holds the one a note describes. */
    seats: () => seatsFromNotes(sql),
    seatNamed: positionByIdOrAlias,
    seatActor: (note) => seatActorAt(sql, note),
    /** The people here by handle, and whether the four kinds of message are on. */
    people: () => handlesKept(sql),
    fourMessages: () => fourMessagesHere(sql),
  });
  made.set(sql, db);
  return db;
}
