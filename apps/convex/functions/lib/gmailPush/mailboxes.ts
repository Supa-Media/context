/**
 * Which Gmail connections a Gmail push may look at, and for whom.
 *
 * Push is for the people `mail.in-notes` names, the same people the flagged
 * mail look covers (`lib/googleSync/mailCopy.ts`). A connection is eligible
 * only as a personal workspace's own Gmail that is still connected and not
 * waiting on a reconnect; anything else is left to the timer, as before.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";
import { mailConnectEnabled } from "../googleConnect/config";
import { peopleWithFlag } from "../featureFlags";
import { MAIL_IN_NOTES_FLAG, MAX_FLAGGED, mailInNotesFor, personalWorkspace } from "../googleSync/mailCopy";

/** Gmail connections one person's workspace may hold that a push reads (as the flagged look does). */
const MAX_CONNECTIONS_A_PERSON = 10;

export type PushMailbox = {
  connection: Doc<"googleConnections">;
  workspaceId: Id<"workspaces">;
  ownerId: Id<"users">;
};

/** The push mailbox a connection is, or null when push must leave it to the timer. */
export async function pushMailboxFor(ctx: QueryCtx, connectionId: Id<"googleConnections">): Promise<PushMailbox | null> {
  if (!mailConnectEnabled()) return null;
  const connection = await ctx.db.get(connectionId);
  return connection === null ? null : await eligible(ctx, connection);
}

async function eligible(ctx: QueryCtx, connection: Doc<"googleConnections">): Promise<PushMailbox | null> {
  if (connection.disconnectedAt !== undefined || connection.gmail === undefined) return null;
  if (!connection.products.includes("gmail")) return null;
  if (connection.health === "reconnect_required") return null;
  const workspace = await ctx.db.get(connection.workspaceId);
  if (workspace === null || workspace.kind !== "personal") return null;
  if (!(await mailInNotesFor(ctx, workspace.createdBy))) return null;
  return { connection, workspaceId: workspace._id, ownerId: workspace.createdBy };
}

/** Up to `MAX_FLAGGED` eligible Gmail connections of flagged people, as the gateway names them. */
export async function listPushMailboxes(ctx: QueryCtx): Promise<{ connectionId: string; address: string }[]> {
  if (!mailConnectEnabled()) return [];
  const people = await peopleWithFlag(ctx, MAIL_IN_NOTES_FLAG);
  const rows: Doc<"googleConnections">[] = [];
  if (people.everyone) {
    rows.push(
      ...(await ctx.db
        .query("googleConnections")
        .withIndex("by_sync_due", (q) => q.eq("disconnectedAt", undefined))
        .take(MAX_FLAGGED)),
    );
  } else {
    for (const userId of people.userIds.slice(0, MAX_FLAGGED)) {
      const workspace = await personalWorkspace(ctx, userId);
      if (workspace === null) continue;
      rows.push(
        ...(await ctx.db
          .query("googleConnections")
          .withIndex("by_workspace", (q) => q.eq("workspaceId", workspace._id))
          .take(MAX_CONNECTIONS_A_PERSON)),
      );
    }
  }
  const mailboxes: { connectionId: string; address: string }[] = [];
  for (const row of rows) {
    if (mailboxes.length >= MAX_FLAGGED) break;
    if ((await eligible(ctx, row)) === null) continue;
    mailboxes.push({ connectionId: row._id, address: row.address });
  }
  return mailboxes;
}
