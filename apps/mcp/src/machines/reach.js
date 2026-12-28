/**
 * Which computers a job's grant reaches:
 *
 * - A person's own texts (`context_texts`): every computer in the workspaces
 *   their grant covers as a member, their own first.
 * - A group chat (`context_texts_group`): none. A group's work runs in Tex's
 *   cloud, never on a person's computer (SUPA-367, Seyi, 2026-12-24). Only a
 *   run that began on a computer lent to the chat before that is still found
 *   (`started`), to be read, messaged or stopped: the control plane names the
 *   chat's lent computers for it, by the grant's token hash
 *   (`texMachinesForChat`).
 */

import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
export { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const CHAT_KEY = /^[0-9a-f]{64}$/;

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
 * The workspace a job's call names, when this grant reaches a computer there, or null. A person's own texts reach
 * the workspaces they are a member of. A group reaches none, except with `started`: for a run already going there,
 * whose asker the caller checks, the workspaces the computers once lent to that chat are in.
 */
export async function reachedWorkspace(session, controlPlane, workspaceId, { started = false } = {}) {
  if (typeof workspaceId !== "string" || !ID.test(workspaceId)) return null;
  if (session.actorClientId === TEXTS_GROUP_CLIENT_ID) {
    if (!started || !CHAT_KEY.test(session.texChatId ?? "")) return null;
    // Asked by the grant itself (its token's hash): the control plane takes the chat and its person from the grant, and
    // lists nothing unless that person is one of the chat's people. The key alone opens nothing.
    const lent = await controlPlane.texMachinesForChat(session).catch(() => []);
    return lent.some((entry) => entry?.workspaceId === workspaceId) ? { workspaceId } : null;
  }
  const covered = (session.workspaces || []).find((entry) => entry.workspaceId === workspaceId);
  if (!covered || covered.homeOnly === true || covered.setupOnly === true) return null;
  return covered;
}
