/**
 * Which computers a job's grant reaches:
 *
 * - A person's own texts (`context_texts`): every computer in the workspaces
 *   their grant covers as a member, their own first.
 * - A group chat (`context_texts_group`): only the computers their owners lent
 *   that chat ("use my Studio Mac here"), read from the control plane at each
 *   call (`texMachinesForChat`, by the grant's token hash), live and with their owner still in the chat.
 *   A group's grant reaches only its shared workspace, never a person's own,
 *   so a lent laptop is reached through the lending, not the grant.
 *   With `tex.no-group-lending` on for the asker or the owner the control
 *   plane lists none, so no new work starts there (SUPA-367).
 *
 * Who in the chat may send it work, and whether its owner asks first, is the
 * computer's own rule in its workspace object (`machines.js` `admit`), under
 * the chat's key from `jobChatOf`.
 */

import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
export { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const CHAT_KEY = /^[0-9a-f]{64}$/;

/** What a person is told when lending has ended for them (`tex.no-group-lending`), in the app and by Tex. */
export const LENDING_OFF = "Lending a computer to a group is going away. A group's long work runs in Tex's cloud, with nothing to set up.";

/** The chat a job's ask comes from, as the owner's rules name it: `texts-<user>` for their own texts, `group-<key>` for a group. */
export function jobChatOf(session) {
  if (session.actorClientId === TEXTS_CLIENT_ID) return `texts-${session.actorUserId}`;
  if (session.actorClientId === TEXTS_GROUP_CLIENT_ID && CHAT_KEY.test(session.texChatId ?? "")) return groupChatId(session.texChatId);
  return null;
}

/** A group chat's key in a computer's rules: within the 64 characters a rule's key may have. */
export function groupChatId(groupKey) {
  return `group-${groupKey.slice(0, 58)}`;
}

/**
 * The computers lent to this group chat, or null when the session is not a group's. `started`: for a run already going
 * there, which outlives lending being turned off.
 */
export async function lentToChat(controlPlane, session, { started = false } = {}) {
  if (session.actorClientId !== TEXTS_GROUP_CLIENT_ID || !CHAT_KEY.test(session.texChatId ?? "")) return null;
  // Asked by the grant itself (its token's hash): the control plane takes the chat and its person from the grant, and
  // lists nothing unless that person is one of the chat's people. The key alone opens nothing.
  const lent = await controlPlane.texMachinesForChat(session, { started }).catch(() => []);
  return lent.filter((entry) => ID.test(entry?.workspaceId ?? "") && ID.test(entry?.machineId ?? ""));
}

/**
 * The workspace a job's call names, when this grant reaches a computer there, or null. A person's own texts reach
 * the workspaces they are a member of; a group reaches only those a lent computer is in (and, given `machineId`, only
 * that computer). `started` only for a run already going there, whose asker the caller checks.
 */
export async function reachedWorkspace(session, controlPlane, workspaceId, machineId = null, { started = false } = {}) {
  if (typeof workspaceId !== "string" || !ID.test(workspaceId)) return null;
  const lent = await lentToChat(controlPlane, session, { started });
  if (lent !== null) {
    const hit = lent.find((entry) => entry.workspaceId === workspaceId && (machineId === null || entry.machineId === machineId));
    return hit ? { workspaceId } : null;
  }
  const covered = (session.workspaces || []).find((entry) => entry.workspaceId === workspaceId);
  if (!covered || covered.homeOnly === true || covered.setupOnly === true) return null;
  return covered;
}
