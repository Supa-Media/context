/**
 * What is on screen, and the address that says it (`screens/page/mailAddress.ts`). A chat is addressed by the note its mail
 * is kept in, so the keys the reads use never show, and an address opens only what the server lets its reader read.
 */

import { newGroupOf } from "./groups";
import { MAIL_HOME, type MailAddress } from "../../page/mailAddress";
import type { PageLink } from "../parts/MailWords";
import { waitingId } from "./outgoing";
import type { MailState } from "./store";
import type { AskRow, MailParty, MailView, PeopleMap } from "./types";
import { noteHref } from "@context/mail/host/start";
import { pageName } from "./words";

/** What the middle holds. `null` is a phone's list, or a pointer's page before anything is chosen. */
export type Place = { kind: "asks" } | { kind: "closed" } | { kind: "tex" } | { kind: "chat"; chat: string; parties: MailParty[] } | null;
export interface OpenThread {
  thread: string;
  chat: string;
  parties: MailParty[];
}
/** An ask made on a page, with its page, where a thread would be. */
export interface AskedPage {
  ask: string;
  page: PageLink;
}
/** The parts of the page an address says. The rest (a draft, the details, a file) is this visit's own. */
export interface Showing {
  view: MailView;
  place: Place;
  open: OpenThread | null;
  asked: AskedPage | null;
  page: PageLink | null;
  /** The words in the search, or null where it is closed. */
  find: string | null;
}

/** The key of a chat there is no mail in yet: who it would be with (`live/wire.ts`). */
const NEW = "new:";
/** A page of another workspace is said with its name in front, `@other/projects/plan.md`, so a refresh finds it again. */
const pathOf = ({ path, workspace }: PageLink): string => (workspace === undefined ? path : `@${workspace}/${path}`);
function linkTo(said: string): PageLink {
  const [, workspace, path = said] = /^@([a-z0-9][a-z0-9-]*)\/(.+)$/.exec(said) ?? [];
  return { path, href: workspace === undefined ? "" : noteHref(workspace, path), title: pageName(path), ...(workspace === undefined ? {} : { workspace }) };
}

/** The note a thread is kept in, as the reads have said it, or null while none has. */
function noteOfThread(state: MailState, { thread, chat }: OpenThread): string | null {
  const read = state.mail[thread]?.thread?.note;
  if (read) return read;
  const threads = state.threads[chat];
  const row = [...(threads?.open.rows ?? []), ...(threads?.closed.rows ?? [])].find((each) => each.thread === thread);
  const sections = state.asks.sections;
  const ask = sections === null ? undefined : [...sections.you, ...sections.directs, ...sections.team, ...sections.later].find((each) => each.thread === thread);
  return row?.note ?? ask?.note ?? null;
}
function noteOfChat(state: MailState, chat: string): string | null {
  const row = [...(state.chats.inbox.rows ?? []), ...(state.chats.team.rows ?? [])].find((each) => each.chat === chat);
  return row?.note ?? state.threads[chat]?.open.rows?.[0]?.note ?? state.threads[chat]?.closed.rows?.[0]?.note ?? null;
}

/**
 * The address of what is showing, or null while it can't be said: mail whose note no read has named yet, or a thread
 * still waiting to be sent. `list`: a phone, whose first page is the list and not Asks.
 */
export function addressOf(showing: Showing, state: MailState, list: boolean): MailAddress | null {
  const { view, place, open, asked, page, find } = showing;
  const at = { ...MAIL_HOME, view, find };
  if (place?.kind === "tex") return { ...at, view: "tex" };
  if (open !== null) {
    const note = waitingId(open.thread) === null ? noteOfThread(state, open) : null;
    if (note === null) return null;
    return { ...at, view: place?.kind === "asks" || place?.kind === "closed" ? place.kind : view, note, thread: open.thread.slice(open.thread.lastIndexOf(":") + 1), page: page === null ? null : pathOf(page) };
  }
  if (place?.kind === "closed") return { ...at, view: "closed", note: asked === null ? null : pathOf(asked.page) };
  if (place?.kind === "asks") {
    if (asked !== null) return { ...at, view: "asks", note: pathOf(asked.page) };
    // A pointer's page opens on Asks, so there it is the plain address; Team, until its first chat is known, is Team's.
    if (view === "team") return { ...at, view: state.chats.team.rows === null ? "team" : "asks" };
    return { ...at, view: list ? "asks" : "inbox" };
  }
  if (place === null) return at;
  if (newGroupOf(place.chat) !== null) return null;
  if (place.chat.startsWith(NEW)) return { ...at, to: place.chat.slice(NEW.length) };
  const note = noteOfChat(state, place.chat);
  return note === null ? null : { ...at, note };
}

/** What an address shows before anything is asked: everything but a chat, which only the server can say is there. */
export function showingOf(address: MailAddress, list: boolean): Showing & { chat: boolean } {
  const asks = { kind: "asks" } as const;
  const { view, note, thread, find, to } = address;
  const listed = view === "asks" || view === "closed";
  const chat = to !== null || (note !== null && (!listed || thread !== null));
  // Asks is not where someone is while their chat is being found, so nothing is picked in the list until it is.
  const from: Showing = { view: view === "team" ? "team" : "inbox", place: list || chat ? null : asks, open: null, asked: null, page: null, find };
  if (view === "tex") return { ...from, place: { kind: "tex" }, chat: false };
  if (listed) return { ...from, place: { kind: view }, asked: note === null || thread !== null ? null : askedAt(note), chat };
  return { ...from, chat };
}

/** The chat an address names, once it is known, and its thread by its whole id. */
export interface Found {
  chat: string;
  with: MailParty[];
  thread: string | null;
}

/** The chat an address names, where what is already here says so, or null where only the server can. */
export function placedAt({ note, thread, to }: MailAddress, state: MailState, sides: (chat: string, people: PeopleMap) => MailParty[]): Found | null {
  if (note === null || to !== null) return null;
  const kept = state.places[note];
  if (kept !== undefined && (thread === null || kept.note_id !== null)) return { chat: kept.chat, with: kept.with, thread: thread === null ? null : `${kept.note_id}:${thread}` };
  const { sections } = state.asks;
  if (thread === null || sections === null) return null;
  const ask = [...sections.you, ...sections.directs, ...sections.team, ...sections.later].find((each) => each.note === note && each.thread?.endsWith(`:${thread}`) === true);
  return ask === undefined || ask.chat === null ? null : { chat: ask.chat, with: ask.with ?? sides(ask.chat, state.people), thread: ask.thread };
}

/** What an address shows once its chat is found. `first` is what it showed before. */
export function foundAt(address: MailAddress, first: Showing, { chat, with: parties, thread }: Found): Showing {
  const open = thread === null ? null : { thread, chat, parties };
  const place = address.view === "asks" || address.view === "closed" ? { kind: address.view } : { kind: "chat" as const, chat, parties };
  return { ...first, place, open, page: open === null ? null : pageAt(address.page) };
}

/** A page beside the asks, as an address names it. */
export const askedAt = (note: string): AskedPage => ({ ask: `page:${note}`, page: linkTo(note) });
/** The ask a page beside a list of them answers, so its row shows as the open one however the page was come to. */
export function askOpen(list: readonly Pick<AskRow, "ask" | "thread" | "note">[], asked: AskedPage): string {
  return openRequest(list, asked)?.ask ?? asked.ask;
}
export function openRequest<T extends Pick<AskRow, "ask" | "thread" | "note">>(list: readonly T[], { ask, page }: AskedPage): T | undefined {
  const rows = list.filter((each) => each.thread === null);
  return rows.find((each) => each.ask === ask) ?? rows.find((each) => each.note === page.path);
}
export const pageAt = (path: string | null): PageLink | null => (path === null ? null : linkTo(path));
