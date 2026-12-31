/**
 * The workspace object's write hold for a member's sheet save on a bucket-held key (`files/<id>.csv` in production).
 *
 * The workspace object cannot write a bucket key, and a plain pre-put check leaves an await between the object's
 * answer and the bucket write: a grant revoked or a narrowing mark opened in that gap would still let the save land
 * (code-guide F3). So `ws.file.memberHold` re-checks the grant and marks in one call and records a short-lived hold
 * token; every call that can change rows, rules, grants, members or marks waits while a hold is live and answers
 * `503 busy` if it outlasts `MEMBER_HOLD_WAIT_MS`. The gateway writes the bucket under that hold and releases it in a
 * `finally`; a gateway that dies leaves the hold to expire at `MEMBER_HOLD_TTL_MS`.
 *
 * A narrowing change that arrives after the hold is refused until the hold ends, and one that arrived before is a
 * mark or row the hold's check waits on and refuses. Either the save finishes before the revocation, or it writes
 * nothing.
 */

import { MEMBER_EDIT_REFUSED, MEMBER_EDIT_UNAVAILABLE, memberEditVerdict } from "./memberEdit.js";
import { waitForMarks } from "./marks.js";

export const MEMBER_HOLD_OP = "ws.file.memberHold";
export const MEMBER_RELEASE_OP = "ws.file.memberRelease";

/** How long a hold lives if the gateway that opened it dies before releasing it. */
export const MEMBER_HOLD_TTL_MS = 15_000;
/** How long an access-changing call waits for a live hold before answering retryable busy. */
export const MEMBER_HOLD_WAIT_MS = 2_000;
const WAIT_STEP_MS = 20;

const SCHEMA = ["CREATE TABLE IF NOT EXISTS ws_member_holds (token TEXT PRIMARY KEY, until INTEGER NOT NULL)"];
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The hold table over a Durable Object's `sql` (in memory when a fixture has no sql). */
export function workspaceMemberHolds(sql = null, { now = Date.now } = {}) {
  if (sql && typeof sql.exec === "function") for (const statement of SCHEMA) sql.exec(statement);
  const memory = new Map();
  const live = () =>
    sql
      ? all(sql.exec("SELECT token, until FROM ws_member_holds WHERE until > ?", now()))
      : [...memory.entries()].filter(([, until]) => until > now()).map(([token, until]) => ({ token, until }));
  const holds = {
    waiters: 0,
    mutations: 0,
    open(token, ttlMs = MEMBER_HOLD_TTL_MS) {
      const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? Math.min(ttlMs, MEMBER_HOLD_TTL_MS) : MEMBER_HOLD_TTL_MS;
      const until = now() + ttl;
      if (sql) {
        sql.exec("DELETE FROM ws_member_holds WHERE until <= ?", now());
        sql.exec("INSERT INTO ws_member_holds (token, until) VALUES (?, ?) ON CONFLICT(token) DO UPDATE SET until = excluded.until", token, until);
      } else {
        for (const [held, expires] of memory) if (expires <= now()) memory.delete(held);
        memory.set(token, until);
      }
      return { token, until };
    },
    close(token) {
      if (typeof token !== "string" || token === "") return { closed: 0 };
      if (sql) {
        const found = all(sql.exec("SELECT token FROM ws_member_holds WHERE token = ?", token)).length > 0;
        if (found) sql.exec("DELETE FROM ws_member_holds WHERE token = ?", token);
        return { closed: found ? 1 : 0 };
      }
      return { closed: memory.delete(token) ? 1 : 0 };
    },
    active() {
      return live().length > 0;
    },
    /** A mutation gate: refused while a hold is live, so no hold can open between its check and its write. */
    enterMutation() {
      if (holds.active()) return null;
      holds.mutations += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holds.mutations = Math.max(0, holds.mutations - 1);
      };
    },
    beginWait() {
      holds.waiters += 1;
    },
    endWait() {
      holds.waiters = Math.max(0, holds.waiters - 1);
    },
  };
  return holds;
}

/** The object call's hold table, attached on first use. */
export function holdsOf(store) {
  if (!store || typeof store !== "object") return null;
  if (store.memberHolds !== undefined && store.memberHolds !== null) return store.memberHolds;
  const made = workspaceMemberHolds(store.sql ?? null);
  try {
    store.memberHolds = made;
  } catch {
    return made;
  }
  return made;
}

const tokenBytes = () => {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
};

/** The calls that could change who may edit a path, or open the mark that says such a change is coming. */
const BLOCKED = new Set([
  "ws.apply",
  "ws.mark.open",
  "ws.rows.put",
  "ws.rows.remove",
  "ws.rows.snapshot",
  "ws.rules.put",
  "ws.grantFacts.put",
  "ws.access.home",
  "ws.members.put",
  "ws.members.remove",
  "ws.members.snapshot",
  "ws.invites.put",
  "ws.invites.remove",
  "ws.invites.snapshot",
]);
export const blocksMemberHold = (op) => BLOCKED.has(op) || (typeof op === "string" && op.startsWith("ws.write."));

/** Waits while a hold is live; true when one still is after `waitMs`. */
export async function waitForMemberHolds(store, { waitMs = MEMBER_HOLD_WAIT_MS, sleep } = {}) {
  const holds = holdsOf(store);
  if (holds === null || !holds.active()) return false;
  holds.beginWait();
  try {
    const pause = sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    for (let waited = 0; waited < waitMs; waited += WAIT_STEP_MS) {
      await pause(WAIT_STEP_MS);
      if (!holds.active()) return false;
    }
    return holds.active();
  } finally {
    holds.endWait();
  }
}

/** The mutation gate for one object call: `null` means busy (a hold is still live); otherwise a release function. */
export async function enterMemberHoldMutation(store) {
  const holds = holdsOf(store);
  if (holds === null) return () => {};
  if (holds.active()) {
    if (await waitForMemberHolds(store)) return null;
  }
  return holds.enterMutation();
}

/** `ws.file.memberHold`: re-check the member edit grant and open a short hold over the bucket write. */
export async function serveMemberFileHold(store, fields) {
  const path = fields?.path;
  const key = fields?.key;
  const userId = fields?.memberEdit?.userId;
  if (
    typeof path !== "string" || path === "" ||
    typeof key !== "string" || key === "" ||
    typeof userId !== "string" || userId === ""
  ) {
    return { served: false, ...MEMBER_EDIT_UNAVAILABLE };
  }
  const holds = holdsOf(store);
  if (holds === null) return { served: false, ...MEMBER_EDIT_UNAVAILABLE };
  // A narrowing call is waiting: let it go first, so a member's saves cannot starve its change.
  if (holds.mutations > 0 || holds.waiters > 0) return { served: false, ...MEMBER_EDIT_UNAVAILABLE };
  if (await waitForMarks(store.marks ?? null)) return { served: false, ...MEMBER_EDIT_UNAVAILABLE };
  if (holds.mutations > 0 || holds.waiters > 0) return { served: false, ...MEMBER_EDIT_UNAVAILABLE };
  const verdict = memberEditVerdict(store, userId, path);
  if (verdict.unavailable === true) return { served: false, ...MEMBER_EDIT_UNAVAILABLE };
  if (verdict.edit !== true) return { served: false, ...MEMBER_EDIT_REFUSED };
  const row = typeof store.rows?.byPath === "function" ? store.rows.byPath(path) : null;
  if (row === null || row.kind !== "file" || row.storageKey !== key) return { served: false, ...MEMBER_EDIT_UNAVAILABLE };
  // No await from the verdict to the hold: the object cannot take a narrowing change in this step.
  const token = tokenBytes();
  const { until } = holds.open(token, MEMBER_HOLD_TTL_MS);
  return { served: true, token, until };
}

/** `ws.file.memberRelease`: drop a hold once the bucket write has finished (or failed). */
export function serveMemberFileRelease(store, fields) {
  const token = fields?.token;
  if (typeof token !== "string" || token === "") return { ok: false };
  holdsOf(store)?.close(token);
  return { ok: true };
}
