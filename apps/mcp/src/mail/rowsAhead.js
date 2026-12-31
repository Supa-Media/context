/**
 * One of Agent Mail's reads asked of the workspace object beside the store's open, not after it.
 *
 * Both are calls to the same object, and a busy object answers one thing at a time, so the read waited in its line
 * twice: 181 ms at the median and 909 at the 95th percentile for the open alone (production, 2026-12-23). The object
 * judges a member by its own members and rules (`workspaceStore/serve.js` `judgeFor`), so it can be asked as soon as the
 * session is known.
 *
 * Nothing here decides who may see mail. The answer is held for the one session that asked, taken once, and used by
 * `rowsRead.js` only where it would have asked the object exactly this, reader and all; every check it makes of an answer,
 * by the rules the opened store reads, is made of this one. A session whose store does not open never reads it. A guest,
 * a group chat and Tex's setup read are judged by rules the open settles first, so theirs is asked as before. Kept in a
 * WeakMap, never on the session: nothing that spreads, logs or copies a session carries it.
 */

import { actorFor } from "../context/identity.js";
import { audienceOf, objectReader } from "../store/objectLookup.js";
import { HOMES, workspaceClient } from "../workspaceStore/api.js";
import { mailRowsOn } from "../workspaceStore/mailRows/switch.js";
import { rowsFields } from "./rowsRead.js";

const held = new WeakMap();

/** Ask `asked` for `session` now. Never throws, and waits for nothing. */
export function askRowsAhead(session, env, asked) {
  if (!mailRowsOn(env) || session.setupRead === true || audienceOf(session.grantedGroups) !== "member") return;
  if (typeof session.actorUserId !== "string" || session.actorUserId === "") return;
  let client = null;
  try {
    client = workspaceClient(env, session.workspaceId);
  } catch {
    // Not a workspace's name: the store's own open says so.
  }
  const reader = objectReader({ client, home: HOMES.OBJECT, scope: session.scope, names: session.grantedGroups, workspaceId: session.workspaceId, userId: session.actorUserId });
  if (reader === null) return;
  const fields = rowsFields(asked, actorFor(session), reader, true);
  if (fields === null) return;
  // A failed one is null, and is asked again as if it had never gone out.
  held.set(session, { workspaceId: session.workspaceId, fields: JSON.stringify(fields), answer: reader.client.mailRows.ask(fields).catch(() => null) });
}

/** The answer on its way for `session`, once: `(fields, workspaceId) => promise`, or null for any other question. */
export function takeRowsAhead(session) {
  const one = held.get(session);
  held.delete(session);
  return (fields, workspaceId) => (one !== undefined && one.workspaceId === workspaceId && one.fields === JSON.stringify(fields) ? one.answer : null);
}
