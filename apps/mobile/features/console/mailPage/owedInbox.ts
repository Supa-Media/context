/**
 * Agent Mail's Owed tab (SUPA-226, the unified inbox; Dev2, 2026-12-16: "I don't see a unified mailbox"): every open
 * obligation the reader owes, from role mail, a tag in a doc or comment, or a position review, in one list, and what the
 * positions under theirs owe beside it. Read from the gateway's `project_authority { action: "owed" }`, the same action
 * an agent calls over MCP, and "On it" is its `claim`. Pure: no React, no network.
 *
 * What the answer holds: `ob-` handles, note paths the reader may open, thread keys, position ids and titles, bot
 * names, times and counts (`apps/mcp/src/workspaceStore/owedList.js`). Never a message's words, never an account id.
 */

import { withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import { docTitle } from "./commentInbox";
import { nameOf } from "./model";
import { knownPositionWords, positionWords } from "./positionNames";
import { REVIEW_PATH } from "./reviewPane";

export type OwedSource = "mail" | "comment" | "review";

export interface OwedItem {
  readonly id: string;
  readonly source: OwedSource;
  readonly path: string;
  readonly thread: string;
  /** A position review's topic (its path is its `rv-` id, not a note); null for anything else. */
  readonly topic: string | null;
  readonly position: { readonly id: string; readonly title: string | null } | null;
  /** "you", a bot's name, a position id (a review), or null for another person. */
  readonly owedBy: string | null;
  /** Who handles it when that is not who owes it: "you", a bot's name, or null. */
  readonly handledBy: string | null;
  readonly via: string;
  readonly power: string | null;
  readonly openedAt: number;
  readonly dueAt: number | null;
  readonly state: "working" | "waiting" | "blocked";
  /** Who a blocked obligation waits on, as its debtor said (`askBlockers.js`), and until when it holds. */
  readonly blockedOn: string | null;
  readonly blockedUntil: number | null;
  readonly overdue: boolean;
  readonly startedBy: string | null;
  readonly mayClaim: boolean;
}

export interface OwedCounts {
  readonly open: number;
  readonly working: number;
  readonly waiting: number;
  readonly blocked: number;
  readonly overdue: number;
}

export interface Owed {
  readonly yours: readonly OwedItem[];
  readonly team: readonly OwedItem[];
  readonly counts: { readonly yours: OwedCounts; readonly team: OwedCounts };
  readonly more: boolean;
  /** The positions the reader holds: a review is decided as one of them. */
  readonly positions: readonly string[];
}

const SOURCES = new Set<OwedSource>(["mail", "comment", "review"]);
const text = (value: unknown): value is string => typeof value === "string" && value !== "";
const orNull = (value: unknown): string | null => (text(value) ? value : null);
const count = (value: unknown): number => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : 0);

function itemOf(raw: unknown): OwedItem | null {
  if (raw === null || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!text(r.id) || !text(r.path) || !text(r.thread) || !SOURCES.has(r.source as OwedSource) || !Number.isSafeInteger(r.openedAt)) return null;
  const position = r.position !== null && typeof r.position === "object" && text((r.position as Record<string, unknown>).id) ? { id: (r.position as { id: string }).id, title: orNull((r.position as Record<string, unknown>).title) } : null;
  return {
    id: r.id,
    source: r.source as OwedSource,
    path: r.path,
    thread: r.thread,
    topic: r.source === "review" ? orNull(r.topic) : null,
    position,
    owedBy: orNull(r.owedBy),
    handledBy: orNull(r.handledBy),
    via: text(r.via) ? r.via : "holder",
    power: orNull(r.power),
    openedAt: r.openedAt as number,
    dueAt: Number.isSafeInteger(r.dueAt) ? (r.dueAt as number) : null,
    state: r.state === "working" ? "working" : r.state === "blocked" ? "blocked" : "waiting",
    blockedOn: r.state === "blocked" ? orNull(r.blockedOn) : null,
    blockedUntil: r.state === "blocked" && Number.isSafeInteger(r.blockedUntil) ? (r.blockedUntil as number) : null,
    overdue: r.overdue === true,
    startedBy: orNull(r.startedBy),
    mayClaim: r.mayClaim === true,
  };
}

const countsOf = (raw: unknown): OwedCounts => {
  const r = (raw ?? {}) as Record<string, unknown>;
  return { open: count(r.open), working: count(r.working), waiting: count(r.waiting), blocked: count(r.blocked), overdue: count(r.overdue) };
};

/** The gateway's `owed` answer, or null when it is not one. */
export function owedFrom(body: unknown): Owed | null {
  if (body === null || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (b.ok !== true || !Array.isArray(b.yours) || !Array.isArray(b.team)) return null;
  const items = (list: unknown[]) => list.map(itemOf).filter((each): each is OwedItem => each !== null);
  const counts = (b.counts ?? {}) as Record<string, unknown>;
  return { yours: items(b.yours), team: items(b.team), counts: { yours: countsOf(counts.yours), team: countsOf(counts.team) }, more: b.more === true, positions: Array.isArray(b.positions) ? b.positions.filter(text) : [] };
}

/** What the tab's count says: everything you owe that is still open. */
export const owedCount = (owed: Owed | null): number => owed?.counts.yours.open ?? 0;

/** A seat by its title and holder (`positionNames.ts`), anything else in words. */
const seatOr = (slug: string) => positionWords(withoutTextExtension(slug)) ?? nameOf(withoutTextExtension(slug));

const words = (slug: string) => {
  const said = withoutTextExtension(slug).replace(/[-_]+/g, " ").trim();
  return said.charAt(0).toUpperCase() + said.slice(1);
};

/**
 * The row's title: the note the ask is in. Mail reads as the two mailboxes ("Grok bot ↔ Pipeline", from
 * `bots/grok-bot/mail/pipeline.md`); any other note as its folder and name ("Search · Brief").
 */
export function owedTitle(item: Pick<OwedItem, "path"> & { readonly topic?: string | null }): string {
  if (REVIEW_PATH.test(item.path)) return item.topic ?? "Review";
  const parts = item.path.split("/");
  const at = parts.lastIndexOf("mail");
  if (at > 0 && at === parts.length - 2) return `${seatOr(parts[at - 1]!)} ↔ ${seatOr(parts[at + 1]!)}`;
  // A direct conversation (`inbox/mail/direct/pos-1--pos-20.md`, `bot-a--bot-b.md`): its two sides, seats by title.
  const pair = parts[parts.length - 2] === "direct" ? /^(.+?)--(.+)$/.exec(withoutTextExtension(parts[parts.length - 1]!)) : null;
  if (pair !== null) return `${seatOr(pair[1]!.replace(/^bot-(?=.)/, ""))} ↔ ${seatOr(pair[2]!.replace(/^bot-(?=.)/, ""))}`;
  const title = docTitle(item.path);
  const folder = parts.length > 1 ? words(parts[parts.length - 2]!) : "";
  return folder === "" || folder === title ? title : `${folder} · ${title}`;
}

const KIND: Record<OwedSource, string> = { mail: "Mail", comment: "Comment", review: "Review" };

/** Who the row is for, then where it came from: "Chief · Review", "Planner · Mail", "You · Comment". */
export function owedWhere(item: Pick<OwedItem, "position" | "owedBy" | "source">): string {
  const seat = item.position === null ? null : (knownPositionWords(item.position.id) ?? item.position.title ?? positionWords(item.position.id) ?? item.position.id);
  const who = seat ?? (item.owedBy === "you" ? "You" : item.owedBy === null ? "A teammate" : nameOf(item.owedBy));
  return `${who} · ${KIND[item.source]}`;
}

/**
 * The state in words, which say why (UI guide, section 7): "Overdue 3h", "Grok Bot is on it", "You're on it",
 * "Waiting on Grok Bot", "Waiting on you", "Blocked on Billy". `now` for the overdue age.
 */
export function owedStatus(item: OwedItem, now: number = Date.now()): { words: string; tone: "track" | "waiting" | "blocked" } {
  const handler = item.handledBy ?? item.owedBy;
  const name = (who: string | null) => (who === null ? "a teammate" : who === "you" ? "you" : nameOf(who));
  if (item.state === "blocked") return { words: `Blocked on ${item.blockedOn === null ? "someone else" : nameOf(item.blockedOn)}`, tone: "blocked" };
  if (item.state === "working") {
    const by = item.startedBy ?? handler;
    return { words: by === "you" ? "You're on it" : `${capital(name(by))} is on it`, tone: "track" };
  }
  if (item.overdue && item.dueAt !== null) return { words: `Overdue ${spanLabel(now - item.dueAt)}, on ${name(handler)}`, tone: "blocked" };
  return { words: `Waiting on ${name(handler)}`, tone: "waiting" };
}

/** "Grok Bot handles it for you, under mail", when an assistant acts for the reader. */
export function owedHandledLine(item: Pick<OwedItem, "handledBy" | "owedBy" | "power" | "via">): string | null {
  if (item.handledBy === null || item.owedBy !== "you" || item.handledBy === "you") return null;
  if (item.via === "returned") return null;
  const by = nameOf(item.handledBy);
  return item.power === null ? `${by} handles it for you` : `${by} handles it for you, under ${item.power}`;
}

/** "5 min", "3 h", "2 days": how long, in the list's own short words. */
export function spanLabel(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** The groups the tab draws: yours first, then your team's, each untitled group left out when empty. */
export function owedGroups(owed: Owed): { key: "yours" | "team"; title: string; items: readonly OwedItem[] }[] {
  const out: { key: "yours" | "team"; title: string; items: readonly OwedItem[] }[] = [];
  if (owed.yours.length > 0) out.push({ key: "yours", title: "Yours", items: owed.yours });
  if (owed.team.length > 0) out.push({ key: "team", title: "Your team", items: owed.team });
  return out;
}
