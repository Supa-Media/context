/**
 * Comments for you, in Agent Mail (projects/doc-collaboration, part 1: "every comment reaches someone"). The workspace
 * object keeps one item per person and thread (`apps/mcp/src/workspaceStore/commentPings.js`) and lists a reader's
 * items with the quote and the comment read out of the note at their own clearance (`commentInbox.js`). This is the
 * app's pure half: the answer read defensively, the tabs, which items each tab shows, and the words a row says.
 * No React, no storage.
 */

import { withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import { agoLabel } from "@context/mail/host/shell";
import { waitedFor } from "./model";

/** Why an item is for its holder (`PING_REASONS`): a mention, the note's owner, an earlier writer, a subscriber. */
export type CommentReason = "mention" | "owner" | "following" | "subscribed";

/** One "comment for you" item, as the gateway lists it. */
export interface CommentInboxItem {
  readonly noteId: string;
  readonly path: string;
  readonly thread: string;
  /** The commented words, cut by the gateway. */
  readonly quote: string;
  /** The newest comment's words. */
  readonly text: string;
  /** Who wrote it: `@handle` for a person, a client or mail name for an agent. */
  readonly from: string;
  readonly at: string;
  readonly reason: CommentReason;
  /** Unread until its holder replies or resolves there; opening it does not read it. */
  readonly unread: boolean;
  /** A delegate's item left four hours or more. */
  readonly overdue: boolean;
  /** The person a delegate holds this for (`@seyi`), or null. */
  readonly via: string | null;
  /** The delegate holding it, a bot's mail name (`grok-bot`), when it is not the reader's own. */
  readonly bot: string | null;
  readonly resolved: boolean;
  /** Who resolved it, when the gateway says. */
  readonly resolvedBy: string | null;
  /** The quoted words are no longer in the note as they were quoted. */
  readonly textChanged: boolean;
}

export interface CommentCounts {
  readonly total: number;
  readonly unread: number;
  readonly overdue: number;
}

const REASONS: readonly CommentReason[] = ["mention", "owner", "following", "subscribed"];
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** The items and counts of a comments inbox answer, or null for a body this build cannot read. */
export function commentInboxAnswer(body: unknown): { items: CommentInboxItem[]; counts: CommentCounts } | null {
  if (!body || typeof body !== "object") return null;
  const { served, items, counts } = body as Record<string, unknown>;
  if (served !== true || !Array.isArray(items)) return null;
  const out: CommentInboxItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const noteId = str(item.noteId);
    const path = str(item.path);
    const thread = str(item.thread);
    // The gateway sends milliseconds; an ISO string reads the same.
    const at = typeof item.at === "number" && Number.isFinite(item.at) ? new Date(item.at).toISOString() : str(item.at);
    if (noteId === null || path === null || thread === null || at === null) continue;
    const reason = REASONS.find((each) => each === item.reason) ?? "mention";
    out.push({
      noteId,
      path,
      thread,
      quote: str(item.quote) ?? "",
      text: str(item.text) ?? "",
      from: str(item.from) ?? "",
      at,
      reason,
      unread: item.unread === true,
      overdue: item.overdue === true,
      via: str(item.via) || null,
      bot: str(item.bot) || null,
      resolved: item.resolved === true,
      resolvedBy: str(item.resolvedBy) || null,
      textChanged: item.textChanged === true,
    });
  }
  const tally = counts && typeof counts === "object" ? (counts as Record<string, unknown>) : {};
  const count = (value: unknown, fallback: number) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : fallback);
  return {
    items: out,
    counts: {
      total: count(tally.total, out.length),
      unread: count(tally.unread, unreadCount(out)),
      overdue: count(tally.overdue, out.filter((each) => each.overdue).length),
    },
  };
}

/** Agent Mail's one row of tabs. Today's views (Waiting, Bots, Areas, Notes) are pills under Mail. */
export type InboxTab = "all" | "owed" | "mail" | "comments" | "subscribed";

export const INBOX_TABS: readonly { readonly id: InboxTab; readonly label: string }[] = [
  { id: "all", label: "All" },
  // What you and your team owe (SUPA-226, the unified inbox; `owedInbox.ts`).
  { id: "owed", label: "Owed" },
  { id: "mail", label: "Mail" },
  { id: "comments", label: "Comments" },
  { id: "subscribed", label: "Subscribed" },
];

/** An item's place in the selection: never a mail note's path, which has no `|`. */
export function commentKey(item: Pick<CommentInboxItem, "noteId" | "thread">): string {
  return `comment:${item.noteId}|${item.thread}`;
}

/** Whether an item came to the reader through a subscription to its whole doc: only these offer Unsubscribe. */
export function viaSubscription(item: Pick<CommentInboxItem, "reason">): boolean {
  return item.reason === "subscribed";
}

/** The items one tab lists, newest first: Mail lists none, Subscribed what following a doc or thread brought. */
export function commentsFor(tab: InboxTab, items: readonly CommentInboxItem[]): CommentInboxItem[] {
  if (tab === "mail" || tab === "owed") return [];
  const kept = tab === "subscribed" ? items.filter((each) => each.reason === "subscribed" || each.reason === "following") : items;
  return [...kept].sort((a, b) => b.at.localeCompare(a.at) || a.path.localeCompare(b.path));
}

/** The Comments tab's count: items still unread. A resolved item is never news. */
export function unreadCount(items: readonly Pick<CommentInboxItem, "unread" | "resolved">[]): number {
  return items.filter((each) => each.unread && !each.resolved).length;
}

/** The words for a writer: `@john` → "John", `grok-bot` → "Grok Bot", "Codex" stays. */
export function personName(author: string): string {
  const bare = author.replace(/^@/, "");
  // Initials as a handle (`@lk`) read as initials: "LK".
  if (author.startsWith("@") && bare.length <= 2) return bare.toUpperCase();
  return bare
    .split(/[-_]+/)
    .filter((part) => part !== "")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const GENERIC_LEAVES = new Set(["about", "index", "readme", "overview"]);

/**
 * A doc's name for its row: the note's first heading when it is known, else its file name, or its folder's for a
 * folder's own page (`projects/doc-collaboration/about.md` is "Doc collaboration").
 */
export function docTitle(path: string, heading: string | null = null): string {
  if (heading !== null && heading.trim() !== "") return heading.trim();
  const parts = path.split("/");
  let name = withoutTextExtension(leaf(path));
  if (GENERIC_LEAVES.has(name.toLowerCase()) && parts.length > 1) name = parts[parts.length - 2]!;
  const words = name.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Line 2 of a row: who said what, and "New thread ·" first when a subscription to the doc brought it. */
export function rowLine(item: Pick<CommentInboxItem, "from" | "text" | "reason">): string {
  const said = `${personName(item.from)}: ${item.text}`;
  return viaSubscription(item) ? `New thread · ${said}` : said;
}

/** The delegate holding an overdue item, in words ("Grok Bot"), or "an executive assistant" when the gateway names none. */
export function delegateName(item: Pick<CommentInboxItem, "bot">): string {
  return item.bot === null ? "an executive assistant" : personName(item.bot);
}

/** "With Grok Bot · overdue 5 h", or null for an item that is not overdue. */
export function overdueLine(item: Pick<CommentInboxItem, "overdue" | "bot" | "at" | "resolved">, now: number = Date.now()): string | null {
  if (!item.overdue || item.resolved) return null;
  return `With ${delegateName(item)} · overdue ${waitedFor(agoLabel(item.at, now))}`;
}

/** "Resolved by Sayo", or "Resolved" when the gateway does not say who. */
export function resolvedLine(item: Pick<CommentInboxItem, "resolvedBy">): string {
  return item.resolvedBy === null ? "Resolved" : `Resolved by ${personName(item.resolvedBy)}`;
}

/** `<doc>, comment from <Name>[, new][, overdue <age>]`. */
export function commentRowLabel(item: CommentInboxItem, heading: string | null = null, now: number = Date.now()): string {
  const parts = [`${docTitle(item.path, heading)}, comment from ${personName(item.from)}`];
  if (item.unread && !item.resolved) parts.push("new");
  if (overdueLine(item, now) !== null) parts.push(`overdue ${waitedFor(agoLabel(item.at, now))}`);
  return parts.join(", ");
}

/** An item answered here: read, and resolved when that was the answer. What the list shows until the next ask. */
export function answered(items: readonly CommentInboxItem[], key: string, resolved: boolean | null): CommentInboxItem[] {
  return items.map((each) =>
    commentKey(each) === key ? { ...each, unread: false, overdue: false, ...(resolved === null ? {} : { resolved }) } : each,
  );
}

/** A comment's words as plain parts and `@mention` parts, the way the margin draws them (`popoverDom.ts` `bodyNodes`). */
export function mentionParts(text: string): { text: string; mention: boolean }[] {
  const out: { text: string; mention: boolean }[] = [];
  const pattern = /(^|[^\w@])(@[a-z0-9_][\w-]*)/gi;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const start = match.index + match[1]!.length;
    if (start > last) out.push({ text: text.slice(last, start), mention: false });
    out.push({ text: match[2]!, mention: true });
    last = start + match[2]!.length;
  }
  if (last < text.length) out.push({ text: text.slice(last), mention: false });
  return out;
}

/** Whether a search's words are in a comment, its quote, who wrote it or its doc's name; `from:name` matches the writer. */
export function matchesQuery(item: CommentInboxItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === "") return true;
  const from = /^from:(\S+)/.exec(q);
  if (from !== null) return item.from.replace(/^@/, "").toLowerCase().startsWith(from[1]!.replace(/^@/, ""));
  return [item.text, item.quote, item.from, docTitle(item.path)].some((words) => words.toLowerCase().includes(q));
}

/** A day's heading for the All tab: "Today" or "Earlier". */
export function dayGroupOf(at: string, now: number = Date.now()): "Today" | "Earlier" {
  const time = Date.parse(at);
  return !Number.isNaN(time) && new Date(time).toDateString() === new Date(now).toDateString() ? "Today" : "Earlier";
}
