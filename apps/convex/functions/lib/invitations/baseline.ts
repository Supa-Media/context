/**
 * How many invitations sit unanswered for people who text Tex: the baseline for Tex asking them once
 * (SUPA-202; the count-only query raised on the owner's call, 2026-12-09). `functions/invitations.ts:texInviteBaseline`
 * answers it, and `.github/workflows/tex-invite-baseline.yml` prints it. Counts only: never an id, a name, an address
 * or a time, because that job's log is public.
 *
 * A pending invitation counts while it has not expired. It is "to a texter" when its invitee resolves to an account
 * with a linked phone whose sign-in by text is not paused (the same test `texAsk.ts` uses before signalling Tex),
 * and "older than a day" when it was made more than 24 hours ago. Phone invitations are left out: they were made
 * from a chat the person is already in.
 */

import type { QueryCtx } from "../../../_generated/server";
import { phoneSignInPaused } from "../emailProof";
import { resolveAddressedUser } from "../identities";

export const BASELINE_SCAN_CAP = 5_000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface InviteBaseline {
  pending: number;
  toTexters: number;
  toTextersOlderThanDay: number;
  capped: boolean;
}

export async function inviteBaseline(ctx: QueryCtx, now: number): Promise<InviteBaseline> {
  const rows = await ctx.db
    .query("workspaceInvitations")
    .withIndex("by_expiresAt", (q) => q.gt("expiresAt", now))
    .take(BASELINE_SCAN_CAP + 1);
  const capped = rows.length > BASELINE_SCAN_CAP;
  const counts: InviteBaseline = { pending: 0, toTexters: 0, toTextersOlderThanDay: 0, capped };
  const texting = new Map<string, boolean>();
  for (const row of rows.slice(0, BASELINE_SCAN_CAP)) {
    if (row.status !== "pending" || row.inviteeKind === "phone") continue;
    counts.pending += 1;
    const userId = await resolveAddressedUser(ctx, { kind: row.inviteeKind, value: row.invitee });
    if (userId === null) continue;
    let texts = texting.get(userId);
    if (texts === undefined) {
      const link = await ctx.db
        .query("phoneLinks")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .first();
      texts = link !== null && !(await phoneSignInPaused(ctx, userId));
      texting.set(userId, texts);
    }
    if (!texts) continue;
    counts.toTexters += 1;
    if (row.createdAt < now - DAY_MS) counts.toTextersOlderThanDay += 1;
  }
  return counts;
}
