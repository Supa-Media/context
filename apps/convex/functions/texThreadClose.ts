/**
 * STAFF CLOSING ONE CONVERSATION THREAD OF A TEX GROUP CHAT (Billy and Seyi, 2026-12-01).
 *
 * A group chat's conversation threads are an index Tex keeps in the chat's Tex object, in the threads ledger beside
 * its history (`<groupKey>.threads`), appended and never edited, the newest entry per thread winning. Tex finishes a
 * thread itself; this is the narrow way for staff to finish one it kept open by mistake (the Tex Devs chat's "Launch
 * day save bug", 2026-12-01), with no ad hoc production access:
 *
 *   - internal only: run by `.github/workflows/tex-thread-close.yml` (`npx convex run`, the deploy key), never from a
 *     client;
 *   - the existing door and auth: a ticket for the chat's own object only, through the gateway's
 *     `/internal/tex-store` with its secret (`lib/texStore.ts`);
 *   - reads the threads ledger first: a thread that is already finished is left alone, and one it cannot see is
 *     refused, never written blind;
 *   - idempotent: the entry's id is made from the thread's newest entry, so a retried run appends nothing new (the
 *     ledger keeps one copy of an id);
 *   - one entry only, a finished one: it cannot open a thread, write text, or touch any other ledger;
 *   - audited: who ran it, whose yes it was, and the outcome, never the chat's words.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./lib/rowWatch/mutations";
import { recordAudit } from "./lib/audit";
import { consoleTexBuckets } from "./lib/texStore";

const CHAT_KEY = /^[0-9a-f]{64}$/;
const HOME_WORDS = /^[a-z]{2,12}(-[a-z]{2,12}){2}$/;
const THREAD_ID = /^t[1-9][0-9]{0,5}$/;
const OWNER = /^@[\p{L}\p{N}._-]{1,40}$/u;
/** A plain line of words: no control characters, as a thread's description is shown. */
const LINE = /^[^\u0000-\u001f\u007f]+$/;
/** Pages of the threads ledger read at most (`threadsFold.cjs` reads as many). */
const PAGES = 20;
const PAGE = 5000;

type Entry = { id?: unknown; at?: unknown; seq?: unknown; kind?: unknown; thread?: unknown; status?: unknown };

/** Why these inputs can't close a thread, or null. */
export function closeProblem(input: { chat: string; thread: string; owner: string; reason: string; ranBy: string; approvedBy: string }): string | null {
  if (!CHAT_KEY.test(input.chat) && !HOME_WORDS.test(input.chat)) return "name the chat by its key or its home's three words";
  if (!THREAD_ID.test(input.thread)) return "name the thread by its id, like t112";
  if (input.owner !== "dropped" && !OWNER.test(input.owner)) return "owner is an @name, or dropped";
  for (const [name, value, max] of [["reason", input.reason, 240], ["ranBy", input.ranBy, 80], ["approvedBy", input.approvedBy, 160]] as const) {
    if (value.trim().length < 2 || value.length > max || !LINE.test(value)) return `${name} is one line of 2 to ${max} characters`;
  }
  return null;
}

/**
 * What to do with the thread, from the threads ledger's entries: the entry to append, or why nothing is. The id is
 * the thread's newest entry's, so a second run over the same state appends the same id, which the ledger keeps once.
 */
export function closingEntry(entries: Entry[], thread: string, owner: string, reason: string, now: number): { outcome: "closed"; entry: Record<string, unknown> } | { outcome: "not_found" | "already_finished" } {
  const mine = entries.filter((entry) => entry?.kind === "thread" && entry.thread === thread && Number.isSafeInteger(entry.at));
  if (mine.length === 0) return { outcome: "not_found" };
  const newest = mine.sort((a, b) => (a.at as number) - (b.at as number) || Number(a.seq ?? 0) - Number(b.seq ?? 0)).at(-1)!;
  if (newest.status === "finished") return { outcome: "already_finished" };
  const at = Math.max(now, (newest.at as number) + 1);
  return { outcome: "closed", entry: { v: 1, id: `thclose${newest.at}${thread}x`, at, kind: "thread", thread, status: "finished", owner, description: reason.trim() } };
}

/** The chat's key and the workspace its object is ticketed through, by its key or its home's words. */
export const chatFor = internalQuery({
  args: { chat: v.string() },
  returns: v.union(v.null(), v.object({ groupKey: v.string(), workspaceId: v.id("workspaces") })),
  handler: async (ctx, { chat }) => {
    const row = CHAT_KEY.test(chat)
      ? await ctx.db.query("textGroups").withIndex("by_key", (q) => q.eq("groupKey", chat)).first()
      : await ctx.db.query("textGroups").withIndex("by_home_words", (q) => q.eq("homeWords", chat)).first();
    if (!row || !CHAT_KEY.test(row.groupKey) || !row.workspaceId) return null;
    return { groupKey: row.groupKey, workspaceId: row.workspaceId };
  },
});

export const audit = internalMutation({
  args: { workspaceId: v.id("workspaces"), thread: v.string(), outcome: v.string(), ranBy: v.string(), approvedBy: v.string() },
  returns: v.null(),
  handler: async (ctx, { workspaceId, thread, outcome, ranBy, approvedBy }) => {
    await recordAudit(ctx, { workspaceId, action: "tex_thread_closed_by_staff", details: { thread, outcome, ranBy, approvedBy } });
    return null;
  },
});

export const close = internalAction({
  args: { chat: v.string(), thread: v.string(), owner: v.string(), reason: v.string(), ranBy: v.string(), approvedBy: v.string() },
  returns: v.object({ outcome: v.string() }),
  handler: async (ctx, args): Promise<{ outcome: string }> => {
    const problem = closeProblem(args);
    if (problem) return { outcome: `refused: ${problem}` };
    const found: { groupKey: string; workspaceId: Id<"workspaces"> } | null = await ctx.runQuery(internal.functions.texThreadClose.chatFor, { chat: args.chat });
    if (found === null) return { outcome: "refused: no such chat" };
    const owner = `chat:${found.groupKey}`;
    const buckets = consoleTexBuckets(ctx, found.workspaceId, { ticketOwners: [owner] });
    if (buckets === null) return { outcome: "refused: this deployment can't reach Tex's objects" };
    const store = buckets(owner) as unknown as {
      ledgerRead(chat: string, options: object): Promise<{ entries?: Entry[]; next?: number }>;
      ledgerAppend(chat: string, entries: object[]): Promise<{ added?: number }>;
    };
    const ledgerChat = `${found.groupKey}.threads`;
    const entries: Entry[] = [];
    let after = 0;
    for (let page = 0; page < PAGES; page += 1) {
      const read = await store.ledgerRead(ledgerChat, { after, limit: PAGE });
      if (Array.isArray(read?.entries)) entries.push(...read.entries);
      if (!Number.isSafeInteger(read?.next)) break;
      after = read.next as number;
    }
    const plan = closingEntry(entries, args.thread, args.owner, args.reason, Date.now());
    let outcome: string = plan.outcome;
    if (plan.outcome === "closed") {
      const added = await store.ledgerAppend(ledgerChat, [plan.entry]);
      if (!added?.added) outcome = "already_closed";
    }
    await ctx.runMutation(internal.functions.texThreadClose.audit, { workspaceId: found.workspaceId, thread: args.thread, outcome, ranBy: args.ranBy, approvedBy: args.approvedBy });
    return { outcome };
  },
});
