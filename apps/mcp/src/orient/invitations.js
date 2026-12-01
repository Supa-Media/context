/**
 * `orient`'s `## Invitations waiting` (t116, Billy, 2026-12-01): the workspaces the person has been invited to, so an
 * agent offers to join their team's existing workspace instead of the person making a second one. Said only on the
 * person's own personal workspace at the private tier, and only when one is waiting; a control plane that does not
 * answer says nothing rather than holding orient up.
 */

import { invitationsText } from "../tools/workspaces.js";

/** The person's pending invitations, or [] for none, a deployment without them, or any failure. */
export async function readInvitations(store) {
  if (typeof store?.workspaceSetup?.invitations !== "function") return [];
  try {
    const reply = await store.workspaceSetup.invitations({});
    return reply?.ok === true && Array.isArray(reply.list) ? reply.list : [];
  } catch {
    return [];
  }
}

/** The section, or "" when nothing is waiting. */
export function invitationsSection(list) {
  return list.length === 0 ? "" : `## Invitations waiting\n\n${invitationsText(list)}`;
}
