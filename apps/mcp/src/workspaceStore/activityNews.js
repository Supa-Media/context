/**
 * When a workspace last had news for one of its people, and when that person last caught up with it: the "something new"
 * dot on another workspace's mark (SUPA-93, 2027-01-02, replacing a stamp Convex kept of every change and re-sent to
 * every open app).
 *
 * The news is kept nowhere. The newest line of `activity.md`, held in this object, is the answer: an owner's counts every
 * line, anybody else's only the `team` ones, because the time of a private line would tell them of a change they are
 * refused everywhere else. Who is asking is judged here, from this object's own members, so a person's object that
 * still lists a workspace they left learns nothing.
 *
 * The mark is the workspace's row about its own member (`ws_activity_seen`), never the person's: each workspace, hosted
 * by us or not, holds what it needs to answer (decided by the owner, 2027-01-02). Forward only, on this object's clock.
 *
 * `ws.activity.latest` `{userId}` → `{served: false}` where the notes or the members are not read from here, else
 * `{served: true, at, seenAt}`: milliseconds. `at` is null for no line, or none they may know of; `seenAt` only for
 * somebody who is no member here. A member's first ask starts their mark, so nothing from before it ever looks new.
 * `ws.activity.seen` `{userId, agoMs}` → `{served, seenAt}`: they caught up, `agoMs` ago.
 */

import { ACTIVITY_PATH, parseFile } from "../../../../packages/shared/src/activity.cjs";
import { ACCESS_HOMES } from "./access.js";
import { HOMES } from "./api.js";

export const ACTIVITY_LATEST_OP = "ws.activity.latest";
export const ACTIVITY_SEEN_OP = "ws.activity.seen";

/**
 * How long a person's object waits for one workspace: shorter than the app waits for the whole answer (`TOPIC_WAIT_MS` in
 * `useObjectAccess.ts`), so a slow one usually costs only its own dot and unread line, until the next answer.
 */
export const ACTIVITY_WAIT_MS = 1_000;
/** And for it to take a press, which holds up nothing. */
const PRESS_WAIT_MS = 5_000;

/** The marks' table: one row a member. */
export function activityMarks(sql) {
  sql.exec("CREATE TABLE IF NOT EXISTS ws_activity_seen (user_id TEXT PRIMARY KEY, at INTEGER NOT NULL)");
  const get = (userId) => sql.exec("SELECT at FROM ws_activity_seen WHERE user_id = ?", userId).toArray()[0]?.at ?? null;
  const set = (userId, at) => {
    sql.exec("INSERT INTO ws_activity_seen (user_id, at) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET at = MAX(at, excluded.at)", userId, at);
    return get(userId);
  };
  /** They left: if they come back, what happened meanwhile is not news to them. */
  const drop = (userId) => void sql.exec("DELETE FROM ws_activity_seen WHERE user_id = ?", userId);
  return { get, set, drop };
}

const decides = ({ rows, members, activityMarks: marks }) =>
  rows.home() === HOMES.OBJECT && members?.home() === ACCESS_HOMES.OBJECT && marks !== undefined;
const memberOf = (store, userId) => (typeof userId === "string" ? store.members.member(userId) : null);

/** They caught up. Never before their mark began: an age from a device is not trusted further back than that. */
export function activitySeen(store, { userId, agoMs = 0 }, now = Date.now()) {
  if (!decides(store)) return { served: false };
  if (!Number.isSafeInteger(agoMs) || agoMs < 0) return { served: true, error: "bad_time" };
  if (memberOf(store, userId) === null) return { served: true, error: "forbidden" };
  return { served: true, seenAt: store.activityMarks.set(userId, store.activityMarks.get(userId) === null ? now : now - agoMs) };
}

export function activityLatest(store, { userId }, now = Date.now()) {
  if (!decides(store)) return { served: false };
  const { rows, objects } = store;
  const member = memberOf(store, userId);
  if (member === null) return { served: true, at: null, seenAt: null };
  const seenAt = store.activityMarks.get(userId) ?? store.activityMarks.set(userId, now);
  const row = rows.byPath(ACTIVITY_PATH);
  const body = row ? objects.get(row.storageKey ?? `notes/${row.noteId}.md`, {})?.body : null;
  if (!body) return { served: true, at: null, seenAt };
  const times = parseFile(new TextDecoder().decode(body))
    .filter((entry) => member.role === "owner" || entry.vis === "team")
    .map((entry) => Date.parse(entry.at))
    // A line dated ahead of the clock, by hand or by a fast one, is no news yet: nobody could put its dot out.
    .filter((at) => Number.isFinite(at) && at <= now);
  return { served: true, at: times.length === 0 ? null : Math.max(...times), seenAt };
}

/**
 * One question to one workspace's object, or null where it fails or takes too long. `reach` is the client a person's
 * object reaches another workspace's with (`reachClient.js`).
 */
async function askOf(reach, workspaceId, op, fields, waitMs) {
  let timer;
  try {
    const answer = await Promise.race([
      reach(workspaceId)?.call(op, { workspaceId, ...fields }) ?? null,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), waitMs);
      }),
    ]);
    return answer?.served === true ? answer : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Tell one workspace its member caught up. Null where it did not hear. */
export const caughtUp = async (reach, workspaceId, { userId, agoMs }, waitMs = PRESS_WAIT_MS) =>
  await askOf(reach, workspaceId, ACTIVITY_SEEN_OP, { userId, agoMs }, waitMs);

const time = (value) => (Number.isFinite(value) ? value : null);

/** Each of a person's workspaces asked at once: `[{workspaceId, at, seenAt}]`, leaving out one that does not answer. */
export async function newsOf(reach, workspaceIds, userId, waitMs = ACTIVITY_WAIT_MS) {
  const answers = await Promise.all(
    workspaceIds.map(async (workspaceId) => {
      const answer = await askOf(reach, workspaceId, ACTIVITY_LATEST_OP, { userId }, waitMs);
      return answer === null ? null : { workspaceId, at: time(answer.at), seenAt: time(answer.seenAt) };
    }),
  );
  return answers.filter((answer) => answer !== null);
}
