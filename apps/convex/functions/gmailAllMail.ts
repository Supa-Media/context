/**
 * The opt-in all-mail option, one mailbox at a time.
 *
 * Every Gmail connection syncs Inbox plus Sent, and keeps doing so: this is
 * off unless someone turns it on for that one connection. On, the day search
 * is every message but Spam, Trash and Drafts (`buildDayQuery`), so mail a
 * filter archived past the Inbox still lands on its day, on the next pull
 * (push still watches the Inbox). Same `gmail.readonly` scope either way: nothing is asked
 * of Google again. Whether a given mailbox should have it is a privacy call
 * for its owner, so this is an internal mutation, run by hand for one
 * connection, never a default and never a sweep.
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { gmailFoldersFor, gmailSyncFolderValidator } from "./lib/googleConnect/gmailFolders";

export const setGmailAllMail = internalMutation({
  args: { connectionId: v.id("googleConnections"), on: v.boolean() },
  returns: v.union(
    v.object({ ok: v.literal(true), folders: v.array(gmailSyncFolderValidator) }),
    v.object({ ok: v.literal(false), why: v.union(v.literal("not_found"), v.literal("no_gmail")) }),
  ),
  handler: async (ctx, { connectionId, on }) => {
    const row = await ctx.db.get(connectionId);
    if (row === null) return { ok: false as const, why: "not_found" as const };
    if (row.gmail === undefined) return { ok: false as const, why: "no_gmail" as const };
    const folders = gmailFoldersFor(on);
    await ctx.db.patch(connectionId, { gmail: { ...row.gmail, folders } });
    return { ok: true as const, folders };
  },
});
