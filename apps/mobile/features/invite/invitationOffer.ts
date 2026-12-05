/**
 * "You've been invited to join …": the invitation waiting for somebody who
 * already has a workspace of their own (t116, Billy, 2026-12-01: join the
 * team's workspace instead of making a second one).
 *
 * Somebody with nothing of their own is sent to `/invite` by onboarding
 * (`features/onboarding/route.ts`), so this is for everybody else: a person who
 * signed up by text, or was invited after their first sign-in, and would
 * otherwise only meet the invitation in an email. Pure, so every rule is a test.
 */

import { isInvitePath } from "../auth/redirect";
import { isWelcomePath } from "../onboarding/route";

export interface WaitingInvitation {
  token: string;
  slug: string;
  displayName: string;
  role: string;
}

/**
 * The invitation to offer on `pathname`, or `null`: the oldest one not put off
 * this visit, once the person owns a workspace, and never on the invitation or
 * onboarding pages, which answer it themselves.
 */
export function invitationToOffer({
  invitations,
  ownsWorkspace,
  pathname,
  putOff,
}: {
  /** `listMyInvitations`, oldest first; `undefined` while it loads. */
  invitations: readonly WaitingInvitation[] | undefined;
  ownsWorkspace: boolean;
  pathname: string;
  /** Tokens put off with "Not now" in this visit. */
  putOff: ReadonlySet<string>;
}): WaitingInvitation | null {
  if (!ownsWorkspace || invitations === undefined) return null;
  if (isInvitePath(pathname) || isWelcomePath(pathname)) return null;
  return invitations.find((row) => !putOff.has(row.token)) ?? null;
}

/**
 * What the notice says. The workspace only: never who invited them or who is
 * in it, the same rule an agent's offer keeps (`apps/mcp/src/tools/workspaces.js`).
 */
export function invitationNoticeCopy(invitation: Pick<WaitingInvitation, "slug" | "displayName" | "role">): {
  title: string;
  body: string;
} {
  const can = invitation.role === "member" ? "read" : "read and write";
  return {
    title: `You've been invited to ${invitation.displayName}`,
    body: `Join @${invitation.slug} to ${can} its notes with your team. Your own workspace stays yours.`,
  };
}
