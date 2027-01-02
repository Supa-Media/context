/**
 * When a workspace last had news for one of its people: the "something new" dot on another workspace's mark
 * (SUPA-93, 2027-01-02, replacing a stamp Convex kept of every change and re-sent to every open app).
 *
 * Nothing is kept for it. The newest line of `activity.md`, held in this object, is the answer: an owner's counts every
 * line, anybody else's only the `team` ones, because the time of a private line would tell them of a change they are
 * refused everywhere else. Who is asking is judged here, from this object's own members, so a person's object that
 * still lists a workspace they left learns nothing.
 *
 * `ws.activity.latest` `{userId}` → `{served: false}` where the notes or the members are not read from here, else
 * `{served: true, at}`: milliseconds, or null for no line, no member, or none they may know of.
 */

import { ACTIVITY_PATH, parseFile } from "../../../../packages/shared/src/activity.cjs";
import { ACCESS_HOMES } from "./access.js";
import { HOMES } from "./api.js";

export const ACTIVITY_LATEST_OP = "ws.activity.latest";

/** How long a person's object waits for one workspace: a slow one leaves its own dot out, never everybody's. */
export const ACTIVITY_WAIT_MS = 3_000;

export function activityLatest(store, { userId }, now = Date.now()) {
  const { rows, objects, members } = store;
  if (rows.home() !== HOMES.OBJECT || !members || members.home() !== ACCESS_HOMES.OBJECT) return { served: false };
  const member = typeof userId === "string" ? members.member(userId) : null;
  const row = member === null ? null : rows.byPath(ACTIVITY_PATH);
  const body = row ? objects.get(row.storageKey ?? `notes/${row.noteId}.md`, {})?.body : null;
  if (!body) return { served: true, at: null };
  const times = parseFile(new TextDecoder().decode(body))
    .filter((entry) => member.role === "owner" || entry.vis === "team")
    .map((entry) => Date.parse(entry.at))
    // A line dated ahead of the clock, by hand or by a fast one, is no news yet: nobody could put its dot out.
    .filter((at) => Number.isFinite(at) && at <= now);
  return { served: true, at: times.length === 0 ? null : Math.max(...times) };
}

/**
 * The same asked of each of a person's workspaces at once: `[{workspaceId, at}]`, leaving out one that does not answer.
 * `reach` is the client a person's object reaches another workspace's with (`reachClient.js`).
 */
export async function newsOf(reach, workspaceIds, userId, waitMs = ACTIVITY_WAIT_MS) {
  const answers = await Promise.all(
    workspaceIds.map(async (workspaceId) => {
      let timer;
      try {
        const answer = await Promise.race([
          reach(workspaceId)?.call(ACTIVITY_LATEST_OP, { workspaceId, userId }) ?? null,
          new Promise((resolve) => {
            timer = setTimeout(() => resolve(null), waitMs);
          }),
        ]);
        return answer?.served === true ? { workspaceId, at: Number.isFinite(answer.at) ? answer.at : null } : null;
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  return answers.filter((answer) => answer !== null);
}
