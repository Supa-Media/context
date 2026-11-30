/**
 * Which Gmail mail a connection's days are built from.
 *
 * `inbox` and `sent` are Gmail's system labels and the default pair every
 * connection starts with. `all` is the opt-in "all mail" option: every
 * message in the mailbox except Spam, Trash and Drafts, which catches mail a
 * filter archived past the Inbox. It is never offered at connect time and is
 * off for every mailbox until someone turns it on for that one connection
 * (`setGmailAllMail` in `functions/gmailAllMail.ts`). Spam and Trash are
 * deliberately never values here: v1 excludes both unconditionally
 * (`docs/decisions/communications.md`), whichever folders are synced.
 */

import { v } from "convex/values";

/** A synced folder as stored on a connection row and carried on its jobs. */
export const gmailSyncFolderValidator = v.union(v.literal("inbox"), v.literal("sent"), v.literal("all"));

export type GmailSyncFolder = "inbox" | "sent" | "all";

/** The folders every connection starts with, and the only ones the connect flow offers. */
export const DEFAULT_GMAIL_FOLDERS: readonly GmailSyncFolder[] = ["inbox", "sent"];

/** The folders a connection syncs with the all-mail option on (`on`) or off. */
export function gmailFoldersFor(allMail: boolean): GmailSyncFolder[] {
  return allMail ? ["all"] : [...DEFAULT_GMAIL_FOLDERS];
}
