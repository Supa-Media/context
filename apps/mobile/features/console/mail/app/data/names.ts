/**
 * What a side of a chat is called on this page. The reads name a bot by its mail id ("tide-keeper"), and a conversation
 * kept on a note can hold a dozen of them, so every name goes through here: a bot is called what its card says, and a
 * long list is its first two and how many more.
 */

import { useSyncExternalStore } from "react";
import { botFaceMap, botIdentityFor, botsVersion, isAppName, subscribeBots, type BotIdentity } from "../../../faces/botIdentity";
import { helperOfBot, helperParts, helperWords } from "../../../faces/helperName";
import type { ChatRow, ChatSection, MailParty } from "./types";

/** Draws again as the workspace's bot cards are read, for whatever is named or drawn from them. */
export function useBotCards(): number {
  return useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
}

/** The bot a side is: its own card, or for a helper the card of the bot it works for. */
export function botOf(party: Pick<MailParty, "id" | "name" | "kind">): BotIdentity | undefined {
  if (party.kind === "person") return undefined;
  const own = botIdentityFor(party.name) ?? botIdentityFor(party.id);
  if (own !== undefined) return own;
  const parts = helperParts(party.name);
  return parts === null ? undefined : Object.entries(botFaceMap()).find(([key]) => helperOfBot(parts, key))?.[1];
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SPELLED: Readonly<Record<string, string>> = { chatgpt: "ChatGPT", qa: "QA", ceo: "CEO", cto: "CTO", cfo: "CFO", coo: "COO", ui: "UI", ai: "AI" };
/** "tide-keeper" → "Tide Keeper". A name somebody wrote is left as they wrote it. */
const spelled = (name: string): string =>
  SLUG.test(name) ? name.split("-").map((part) => SPELLED[part] ?? part.charAt(0).toUpperCase() + part.slice(1)).join(" ") : name;

/** The names on the accounts of the workspace's people, by `@handle`: a read gives only the handle (`knowPeople`). */
let accountNames: ReadonlyMap<string, string> = new Map();

/**
 * Who is in the workspace, told by whoever draws the page. A name two people share says neither, so both keep their
 * handles.
 */
export function knowPeople(people: readonly { handle?: string; name?: string }[]): void {
  members = people.flatMap((each) => (each.handle ? [{ id: `@${each.handle.replace(/^@/, "")}`, name: `@${each.handle.replace(/^@/, "")}`, seat: "", kind: "person" as const }] : []));
  const named = people.flatMap((each) => (each.handle && each.name?.trim() ? [{ handle: `@${each.handle.replace(/^@/, "")}`, name: each.name.trim() }] : []));
  const same = (name: string) => named.filter((each) => each.name.toLowerCase() === name.toLowerCase()).length;
  accountNames = new Map(named.filter((each) => same(each.name) === 1).map((each) => [each.handle, each.name]));
}

let members: readonly MailParty[] = [];
/** The workspace's people as sides of a chat, each by their handle. */
export const membersKnown = (): readonly MailParty[] => members;

/** Another value whenever `knowPeople` has said something new, for a row that is drawn again only when what it is given changes. */
export const peopleKnown = (): unknown => accountNames;

export function shownName(party: Pick<MailParty, "id" | "name" | "kind">): string {
  const account = party.kind === "person" ? accountNames.get(party.name) : undefined;
  if (account !== undefined) return account;
  const bot = botOf(party);
  return bot !== undefined ? bot.name : (helperWords(party.name) ?? spelled(party.name));
}

/** The line under a name: the position held, unless the name is the position's own (a seat nobody is known to hold). */
export function seatLine(party: MailParty): string {
  return party.seat.toLowerCase() === shownName(party).toLowerCase() ? "" : party.seat;
}

/** The chats with one other whose name another such chat has too: a bot holding two positions. Those rows say which one. */
export function sharedNames(rows: readonly { chat: string; with: readonly MailParty[]; title?: string | null }[]): ReadonlySet<string> {
  const one = rows.filter((row) => !row.title && row.with.length === 1).map((row) => ({ chat: row.chat, name: shownName(row.with[0]!) }));
  return new Set(one.filter((each) => one.some((other) => other.chat !== each.chat && other.name === each.name)).map((each) => each.chat));
}

/** Whether two rows' sides are drawn the same, whichever read each came from. */
export const sameSides = (a: readonly MailParty[], b: readonly MailParty[]): boolean =>
  a === b || (a.length === b.length && a.every((each, at) => each.id === b[at]!.id && each.name === b[at]!.name && each.seat === b[at]!.seat && each.kind === b[at]!.kind));

/** An app, as the read says it or by its name: none of the workspace's own bots. */
export const isApp = (party: MailParty): boolean => party.kind === "app" || (party.kind === "bot" && party.seat === "" && isAppName(party.name) && botOf(party) === undefined);

/** Who a new message can go to: not an app, and not a helper a bot sent off for one piece of work. */
export const canBeWritten = (party: MailParty): boolean => !isApp(party) && (party.kind === "person" || party.seat !== "" || helperParts(party.name) === null);

/** People, seats and bots with a card first, then other bots, then helpers. */
function rank(party: MailParty): number {
  if (party.kind === "person" || party.seat !== "" || botIdentityFor(party.name) !== undefined || botIdentityFor(party.id) !== undefined) return 0;
  return helperParts(party.name) === null ? 1 : 2;
}

/**
 * A chat's sides as it is drawn: whoever a reader would know first, a bot's helper as the bot it works for, and apps
 * only where fewer than two others are left to tell the chat by.
 */
export function shownSides(parties: readonly MailParty[]): MailParty[] {
  const names = new Set<string>();
  const real = parties.filter((each) => !isApp(each));
  return [...(real.length > 1 ? real : parties)]
    .sort((a, b) => Number(isApp(a)) - Number(isApp(b)) || rank(a) - rank(b))
    .filter((each) => {
      const name = shownName(each);
      return !names.has(name) && names.add(name);
    });
}

/** The title of the note a chat is kept on, else "Marlow", "Marlow and Bram", or "Marlow, Bram" with "+9" kept apart, so a narrow row cuts the names and not the count. */
export function chatName(parties: readonly MailParty[], title: string | null = null): { words: string; more: string | null } {
  if (title !== null) return { words: title, more: null };
  const names = shownSides(parties).map(shownName);
  return names.length <= 2 ? { words: names.join(" and "), more: null } : { words: names.slice(0, 2).join(", "), more: `+${names.length - 2}` };
}

/** Every name in full: "Marlow, Quill and Wren". */
export function allNames(parties: readonly MailParty[]): string {
  const names = parties.map(shownName);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

export function namesOf(parties: readonly MailParty[], title: string | null = null): string {
  const { words, more } = chatName(parties, title);
  return more === null ? words : `${words} ${more}`;
}

/** The one line under the box of a chat with several: who gets what is sent. `along`: the reader isn't one of them. */
export function reachWords(parties: readonly MailParty[], along: boolean): string | null {
  const names = shownSides(parties).map(shownName);
  if (names.length < 2) return null;
  const get = names.length === 2 ? `${names.join(" and ")} both get what you send.` : `All ${names.length} get what you send.`;
  return along ? `You’re reading along. ${get}` : get;
}

/** The order "Your people" are listed in: who the reader reports to, works beside, then who reports to them. */
export const YOUR_SECTIONS = ["bosses", "peers", "directs"] as const satisfies readonly ChatSection[];

/** A chat with one person or bot, who is a boss, a peer or a direct of the reader's. */
export const isYours = (row: Pick<ChatRow, "section" | "with">): boolean => row.section !== "others" && shownSides(row.with).length === 1;

/** The reader's people among these rows, bosses first; each part keeps the order it came in. */
export const yourPeople = <T extends Pick<ChatRow, "section" | "with">>(rows: readonly T[]): T[] => YOUR_SECTIONS.flatMap((section) => rows.filter((row) => row.section === section && isYours(row)));
