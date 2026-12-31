/**
 * Mail copied into notes again, only for people with the `mail.in-notes`
 * feature flag (owner, 2026-11-08). The look and its reasons are
 * `lib/googleSync/mailCopy.ts`; this registers it for `crons.ts`.
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { getMembership } from "./lib/workspaceAuth";
import { pushMailboxFor } from "./lib/gmailPush/mailboxes";
import { claimMailPasses, startFlaggedMailPasses } from "./lib/googleSync/mailCopy";

export const startFlagged = internalMutation({
  args: { pushed: v.optional(v.object({ connectionId: v.id("googleConnections"), markedAt: v.number() })) },
  returns: v.object({ started: v.number() }),
  handler: async (ctx, { pushed }) => {
    if (pushed === undefined) return await startFlaggedMailPasses(ctx, Date.now());
    // Only the still-pending mark that caused this wake. A stale wake, a
    // removed owner or a flag change never falls through to the global scan.
    const mailbox = await pushMailboxFor(ctx, pushed.connectionId);
    if (!mailbox || mailbox.connection.push?.pending?.gmail !== pushed.markedAt) return { started: 0 };
    const membership = await getMembership(ctx, mailbox.workspaceId, mailbox.ownerId);
    if (membership?.role !== "owner") return { started: 0 };
    return await claimMailPasses(ctx, Date.now(), [mailbox.connection]);
  },
});
