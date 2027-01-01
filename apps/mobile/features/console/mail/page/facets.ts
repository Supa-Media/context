/**
 * Agent Mail's face row (Seyi, via Dev, 2026-11-29: "see your bots horizontally that are active first, click on them
 * and then it filters to their chats, before you click on a main chat you can see a view with their entire combined
 * history"; "there should also be an area view"; "an area is like a sum total of its sub areas, and then you click on
 * it and it expands the sub areas"). On Bots the row is every bot in the reader's mail, on Areas every top-level area,
 * the one picked opening its sub-areas beside it. A pick narrows the list to its conversations and opens their
 * combined history. Pure: no React, no storage.
 */

import { cardSlug } from "../../files/folderPage/cards";
import { helperParts } from "../../faces/helperName";
import { botNameOf, isPersonName, nameOf, type Conversation } from "./model";

/** A bot or area on the row: its key (a bot's mail name, an area's folder), its words and its newest mail. */
export interface MailFacet {
  readonly key: string;
  readonly label: string;
  /** The newest line in any of its conversations, or "" when none has one. */
  readonly last: string;
  /** How many conversations it is in, sub-areas' included for an area. */
  readonly count: number;
  /** An area's sub-areas, newest first; none for a bot or a sub-area. */
  readonly subs: readonly MailFacet[];
}

/** Mail newer than this marks its bot or area live on the row. */
export const ACTIVE_MS = 15 * 60 * 1000;

/** Names that are never a bot on the row: Context's own setup mail, and plain Claude signing as nobody in particular. */
const NOT_BOTS = new Set(["context", "claude", "everyone"]);

/** The bots a conversation is with: its bot's own mail, and every agent that joined or last wrote in it. */
export function botsIn(conversation: Pick<Conversation, "place" | "joined" | "last">): string[] {
  const names = [...conversation.joined];
  if (conversation.last !== null) names.push(conversation.last.from);
  const out = new Set<string>();
  if (conversation.place.kind === "bot") out.add(conversation.place.bot);
  for (const name of names) {
    if (isPersonName(name) || helperParts(name) !== null) continue;
    const slug = cardSlug(name);
    if (slug !== "" && !NOT_BOTS.has(slug)) out.add(slug);
  }
  return [...out];
}

const newestFirst = (a: MailFacet, b: MailFacet) => b.last.localeCompare(a.last) || a.label.localeCompare(b.label);

/** Every bot in the reader's mail, the one with the newest mail first. */
export function botFacets(conversations: readonly Conversation[]): MailFacet[] {
  const byBot = new Map<string, { label: string; last: string; count: number }>();
  for (const each of conversations) {
    for (const bot of botsIn(each)) {
      const seen = byBot.get(bot) ?? { label: nameOf(bot), last: "", count: 0 };
      // A bot's own mail names it as its folder does ("Shyoh's Muse"), better than its bare mail name.
      const label = each.place.kind === "bot" && each.place.bot === bot ? botNameOf(each.place) : seen.label;
      const at = each.last?.at ?? "";
      byBot.set(bot, { label, last: at > seen.last ? at : seen.last, count: seen.count + 1 });
    }
  }
  return [...byBot].map(([key, seen]) => ({ key, ...seen, subs: [] })).sort(newestFirst);
}

/** An area conversation's folder below the Areas folder, "devops/Workhorse"; null for any other conversation. */
function areaPathOf(conversation: Pick<Conversation, "place">, areasRoot: string): string | null {
  if (conversation.place.kind !== "area") return null;
  const area = conversation.place.area;
  return area.startsWith(`${areasRoot}/`) ? area.slice(areasRoot.length + 1) : null;
}

/**
 * Every top-level area with mail, newest first, each the sum of itself and its sub-areas, and each sub-area (any depth,
 * named by its path below the top: "Tex / Answer quality") listed under it.
 */
export function areaFacets(conversations: readonly Conversation[], areasRoot: string): MailFacet[] {
  const tops = new Map<string, { last: string; count: number; subs: Map<string, { last: string; count: number }> }>();
  for (const each of conversations) {
    const rel = areaPathOf(each, areasRoot);
    if (rel === null || rel === "") continue;
    const [top, ...rest] = rel.split("/");
    const at = each.last?.at ?? "";
    const seen = tops.get(top!) ?? { last: "", count: 0, subs: new Map() };
    seen.last = at > seen.last ? at : seen.last;
    seen.count += 1;
    if (rest.length > 0) {
      const sub = rest.join("/");
      const had = seen.subs.get(sub) ?? { last: "", count: 0 };
      seen.subs.set(sub, { last: at > had.last ? at : had.last, count: had.count + 1 });
    }
    tops.set(top!, seen);
  }
  return [...tops]
    .map(([top, seen]) => ({
      key: `${areasRoot}/${top}`,
      label: nameOf(top),
      last: seen.last,
      count: seen.count,
      subs: [...seen.subs]
        .map(([sub, had]) => ({ key: `${areasRoot}/${top}/${sub}`, label: sub.split("/").join(" / "), last: had.last, count: had.count, subs: [] }))
        .sort(newestFirst),
    }))
    .sort(newestFirst);
}

/** Whether a conversation is one of a facet's: with that bot, or in that area or any area under it. */
export function inFacet(conversation: Pick<Conversation, "place" | "joined" | "last">, view: "bots" | "areas", key: string): boolean {
  if (view === "bots") return botsIn(conversation).includes(key);
  return conversation.place.kind === "area" && (conversation.place.area === key || conversation.place.area.startsWith(`${key}/`));
}

/** The facet a key names, a sub-area's included, or null. */
export function facetOf(facets: readonly MailFacet[], key: string | null): MailFacet | null {
  if (key === null) return null;
  for (const facet of facets) {
    if (facet.key === key) return facet;
    const sub = facet.subs.find((each) => each.key === key);
    if (sub !== undefined) return sub;
  }
  return null;
}

/** The top-level area whose sub-areas are open: the one picked, or the one holding the sub-area picked. */
export function openArea(facets: readonly MailFacet[], key: string | null): string | null {
  if (key === null) return null;
  return facets.find((facet) => facet.key === key || facet.subs.some((sub) => sub.key === key))?.key ?? null;
}

/** How many conversations' notes a combined history reads at most: the newest, so a busy bot's opens at once. */
export const COMBINED_MAX = 24;

/**
 * One facet's conversations as a single read-only conversation: every note of its newest `COMBINED_MAX`, read together
 * by the thread, oldest line first. Nothing is written here; a line's chip opens the conversation it is in.
 */
export function combinedConversation(facet: MailFacet, conversations: readonly Conversation[], view: "bots" | "areas"): Conversation | null {
  const mine = conversations.filter((each) => inFacet(each, view, facet.key)).sort((a, b) => (b.last?.at ?? "").localeCompare(a.last?.at ?? ""));
  const first = mine[0];
  if (first === undefined) return null;
  const paths = [...new Set(mine.slice(0, COMBINED_MAX).flatMap((each) => each.paths ?? [each.path]))];
  const apps = Object.assign({}, ...mine.map((each) => each.apps ?? {})) as Record<string, string>;
  const joined = view === "bots" ? [facet.key] : [];
  return {
    ...first,
    path: paths[0]!,
    paths,
    apps,
    joined,
    place: view === "bots" ? { kind: "bot", bot: facet.key } : { kind: "note" },
    title: facet.label,
    other: facet.label,
    where: "",
    fresh: false,
    waitingOn: null,
    waiting: null,
    threads: 0,
  };
}

/** "Active", "12 min", "3 h", "2 d": how long since a facet's newest mail, as its face's second line says it. */
export function facetAge(last: string, now: number = Date.now()): string {
  const time = Date.parse(last);
  if (Number.isNaN(time)) return "";
  const minutes = Math.max(0, Math.round((now - time) / 60_000));
  if (now - time < ACTIVE_MS) return "Active";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} h`;
  return `${Math.round(minutes / 1440)} d`;
}
