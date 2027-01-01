/**
 * What the gateway's mail answers carry, read into the page's own shapes (SUPA-292). Three things are settled here so
 * nothing above has to ask: a time is an ISO string (the rows keep milliseconds), the reader is one id however many
 * seats they hold, and an answer missing what a row needs drops that row rather than drawing it half made.
 */

import { interactionOf } from "@context/sdk/interactions";
import { newGroupOf } from "../data/groups";
import { readBotSign } from "@context/shared/src/botSign.cjs";
import { learnBot } from "../data/botState";
import { commentFromQuery } from "../../../files/comments/wantedThread";
import { ENDS } from "../data/ends";
import type { Answered, AskResult, AskRow, AsksDone, AsksPage, ChatAt, ChatRow, ChatSection, ChatSides, ChatsPage, ClosedPage, ClosedRow, MailParty, MessageKind, MessageRow, OneThread, PeopleMap, SearchPage, Sent, ThreadPage, ThreadRow, ThreadsPage, ThreadState } from "../data/types";

type Raw = Record<string, unknown>;
const raw = (value: unknown): Raw | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : null);
const word = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
const list = <T>(value: unknown, read: (each: Raw) => T | null): T[] =>
  Array.isArray(value) ? value.map((each) => raw(each)).map((each) => (each === null ? null : read(each))).filter((each): each is T => each !== null) : [];

export function timeOf(value: unknown): string | null {
  const ms = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
  // A Date holds at most this many milliseconds; one past it throws when written.
  return Number.isFinite(ms) && Math.abs(ms) <= 8.64e15 ? new Date(ms).toISOString() : null;
}

/** The key of a chat that does not exist yet, until its first message makes one, and who it would be with. */
const NEW = "new:";
export const newChatWith = (id: string) => `${NEW}${id}`;
export const newWith = (chat: string): string | null => (chat.startsWith(NEW) ? chat.slice(NEW.length) : null);

/** Where a first message goes, as `start` names it: a chat there is, someone there is none with yet, or a group to make. */
export function startOf(chat: string): Record<string, unknown> {
  const group = newGroupOf(chat);
  if (group !== null) return { group: { name: group.name, members: group.with.map((each) => each.id) } };
  const to = newWith(chat);
  return to === null ? { chat } : { to };
}
const groupOf = (each: Raw): { group?: { in: boolean } } => {
  const group = raw(each.group);
  return group === null ? {} : { group: { in: group.in === true } };
};

/** What the assistant made of an ask: left to the reader by a name, or null for not looked at. */
const lookedOf = (value: unknown): AskRow["looked"] => {
  const said = raw(value);
  return said === null ? null : { name: word(said.name) ?? "your assistant", why: word(said.why) };
};

/** An answer that is not one: the caller treats it as a read that failed. */
export class NotMail extends Error {
  constructor(
    words: string,
    /** The status it came with, or undefined where nothing answered. */
    readonly status?: number,
  ) {
    super(words);
  }
}

const SECTIONS: readonly ChatSection[] = ["bosses", "peers", "directs", "others"];
const STATES: readonly ThreadState[] = ["open", "waiting", "answered", "closed"];
const KINDS: readonly MessageKind[] = ["ask", "reply", "note", "ack", "close", "topic"];

const answeredOf = (each: Raw): { answer?: Answered } => (each.answer === "done" || each.answer === "cant" ? { answer: each.answer } : {});

/** Reads answers for one reader, whom every id of theirs is turned into. */
export class Wire {
  /** Every id that has turned out to be the reader: their name, and the seats they hold. */
  private readonly mine: Set<string>;
  /** Who each chat is with, as the reads said; the key alone does not say which side is the reader. */
  private readonly withs = new Map<string, MailParty[]>();

  /** The chats that are groups: one left with two in it is still the group, and no chat with that one. */
  private readonly groups = new Set<string>();

  constructor(readonly me: string) {
    this.mine = new Set([me]);
  }

  private learn(answer: Raw): void {
    if (Array.isArray(answer.me)) for (const id of answer.me) if (word(id) !== null) this.mine.add(id as string);
  }
  private id = (value: unknown): string | null => {
    const id = word(value);
    return id !== null && this.mine.has(id) ? this.me : id;
  };
  private party = (value: Raw): MailParty | null => {
    const id = this.id(value.id);
    if (id === null) return null;
    if (value.kind === "bot") learnBot([id], readBotSign(value.bot));
    const seat = word(value.seat) ?? "";
    // A seat nobody holds still has a title, which is then its name.
    return { id, name: word(value.name) ?? (seat || id), seat: word(value.name) === null ? "" : seat, kind: value.kind === "person" || value.kind === "app" ? value.kind : "bot" };
  };
  private people(answer: Raw): PeopleMap {
    const map = raw(answer.people);
    const each = map === null ? [] : list(Object.values(map), this.party);
    return Object.fromEntries(each.map((party) => [party.id, party]));
  }
  private begin(value: unknown): { answer: Raw; page: { next: string | null; people: PeopleMap } } {
    const answer = raw(value);
    if (answer === null) throw new NotMail("not an answer");
    this.learn(answer);
    return { answer, page: { next: word(answer.next), people: this.people(answer) } };
  }

  /** Learn who the chats of a saved copy are with, before any read has said. */
  recall(chats: readonly ChatRow[]): void {
    for (const each of chats) if (!this.withs.has(each.chat)) this.keep(each.chat, each.with, { group: each.group });
  }

  /** Who a chat is with. Before a read has said, the key's own two sides, less the reader. */
  sides(chat: string, people: PeopleMap): MailParty[] {
    const known = this.withs.get(chat);
    if (known !== undefined) return known;
    const group = newGroupOf(chat);
    if (group !== null) return group.with;
    // A chat not begun yet is named by who it would be with.
    const ids = [...new Set((newWith(chat) ?? chat).split("--").map((each) => this.id(each)!))].filter((id) => id !== this.me);
    return ids.map((id) => people[id] ?? { id, name: id, seat: "", kind: "bot" });
  }
  /** The chat that is between the reader and only this one, where a read has shown it. */
  chatOf(id: string): string | null {
    for (const [chat, sides] of this.withs) if (sides.length === 1 && sides[0]!.id === id && !this.groups.has(chat)) return chat;
    return null;
  }

  private keep(chat: string, sides: MailParty[], each: Raw): void {
    this.withs.set(chat, sides);
    if (raw(each.group) !== null) this.groups.add(chat);
  }
  /** Who a thread, an ask or a hit is with, kept for its chat as a row of the list is. */
  private sidesOf(each: Raw, chat: string | null): ChatSides {
    const sides = Array.isArray(each.with) ? list(each.with, this.party).filter((party) => party.id !== this.me) : [];
    if (chat === null || sides.length === 0) return { title: word(each.title), ...groupOf(each) };
    this.keep(chat, sides, each);
    return { title: word(each.title), ...groupOf(each), with: sides };
  }

  chats(value: unknown): ChatsPage {
    const { answer, page } = this.begin(value);
    if (!Array.isArray(answer.chats)) throw new NotMail("no chats");
    const chats = list(answer.chats, (each) => this.chatRow(each));
    const pinned = Array.isArray(answer.pinned) ? { pinned: list(answer.pinned, (each) => this.chatRow(each, true)) } : {};
    return { ...page, chats, ...pinned, first: answer.first === true };
  }
  private chatRow(each: Raw, pinned = false): ChatRow | null {
    const chat = word(each.chat);
    const last_at = timeOf(each.last_at);
    const sides = list(each.with, this.party).filter((party) => party.id !== this.me);
    if (chat === null || sides.length === 0) return null;
    const section = SECTIONS.find((one) => one === each.section) ?? "others";
    // One of the reader's people there is no mail with yet: the row opens an empty chat, ready for the first message.
    const none = each.last_at === null && (section !== "others" || pinned) && sides.length === 1;
    if (last_at === null && !none) return null;
    if (!none) this.keep(chat, sides, each);
    return {
      chat: none ? newChatWith(sides[0]!.id) : chat,
      with: sides,
      title: word(each.title),
      ...groupOf(each),
      section,
      ...(word(each.filed) === null ? {} : { filed: word(each.filed)! }),
      note: none ? null : word(each.note),
      last_at: last_at ?? "",
      waiting_on_you: each.waiting === "you",
      overdue: each.overdue === true,
      waiting_on: this.id(each.waiting_on),
      ...(each.muted === true ? { muted: true as const } : {}),
      unread: each.unread === true,
      ...(each.unread === true && count(each.unread_count) > 0 ? { unread_count: count(each.unread_count) } : {}),
    };
  }

  private thread = (each: Raw): ThreadRow | null => {
    const thread = word(each.thread);
    const last_at = timeOf(each.last_at);
    if (thread === null || last_at === null) return null;
    return {
      thread,
      note: word(each.note),
      topic: word(each.topic) ?? "",
      state: STATES.includes(each.state as ThreadState) ? (each.state as ThreadState) : "open",
      waiting_on: this.id(each.waiting_on),
      ...(each.progress === true ? { progress: true as const } : {}),
      since: timeOf(each.since),
      last_at,
      last_from: this.id(each.last_from) ?? "",
      last_app: word(each.last_app),
      excerpt: word(each.excerpt) ?? "",
      count: count(each.count),
      unread: each.unread === true,
      ...(each.muted === true ? { muted: true as const } : {}),
      ...(each.archived === true ? { archived: true as const } : {}),
      ...(timeOf(each.back_at) === null ? {} : { back_at: timeOf(each.back_at)! }),
      closed_by: this.id(each.closed_by),
      reason: word(each.reason),
      ...answeredOf(each),
      ...(each.ends === undefined ? {} : { ends: ENDS.find((one) => one === each.ends) ?? null }),
    };
  };
  threads(value: unknown): ThreadsPage {
    const { answer, page } = this.begin(value);
    if (!Array.isArray(answer.threads)) throw new NotMail("no threads");
    return { ...page, threads: list(answer.threads, this.thread), closed_count: count(answer.closed_count) };
  }

  /** Several chats' first threads, by chat. One that is missing or not this reader's is left out. */
  several(value: unknown): Record<string, ThreadsPage> {
    const { answer, page } = this.begin(value);
    if (!Array.isArray(answer.chats)) throw new NotMail("no chats");
    const pages = list(answer.chats, (each) => {
      const chat = word(each.chat);
      return chat === null || !Array.isArray(each.threads) ? null : ([chat, { ...page, next: word(each.next), threads: list(each.threads, this.thread), closed_count: count(each.closed_count) }] as const);
    });
    return Object.fromEntries(pages);
  }

  one(value: unknown): ThreadPage {
    const { answer, page } = this.begin(value);
    const held = raw(answer.thread);
    const row = held === null ? null : this.thread(held);
    const chat = held === null ? null : word(held.chat);
    if (held === null || row === null || chat === null || !Array.isArray(answer.messages)) throw new NotMail("no thread");
    const thread: OneThread = { ...row, ...this.sidesOf(held, chat), chat, note: word(held.note) ?? "", may_close: held.may_close === true };
    const messages = list(answer.messages, (each): MessageRow | null => {
      const message = word(each.message);
      const at = timeOf(each.at);
      const from = this.id(each.from);
      if (message === null || at === null || from === null) return null;
      return {
        message,
        at,
        from,
        to: this.id(each.to) ?? "",
        kind: KINDS.includes(each.kind as MessageKind) ? (each.kind as MessageKind) : "note",
        ...answeredOf(each),
        text: typeof each.text === "string" ? each.text : "",
        reply_to: word(each.reply_to),
        app: word(each.app),
        to_seat: word(each.to_seat),
        comment_on: word(each.comment_on),
        ...(each.read_at === null ? { read_at: null } : timeOf(each.read_at) === null ? {} : { read_at: timeOf(each.read_at) }),
      };
    });
    return { ...page, thread, messages };
  }

  asks(value: unknown): AsksPage {
    const { answer, page } = this.begin(value);
    const counts = raw(answer.counts);
    if (counts === null) throw new NotMail("no asks");
    const row = (each: Raw): AskRow | null => {
      const [thread, chat, note, since] = [word(each.thread), word(each.chat), word(each.note), timeOf(each.since)];
      const ask = word(each.ask) ?? word(each.key);
      const key = word(each.key);
      // A doc ask's key says what asked: `assignee`, `finished` for a project to accept, or `l` and a hash for a line (`apps/mcp/src/workspaceStore/docAsks.js`).
      const by = key === "assignee" || key === "finished" ? key : key !== null && /^l[0-9a-f]{8}$/.test(key) ? "line" : null;
      if (ask === null || since === null || ((thread === null || chat === null) && note === null)) return null;
      return {
        ...this.sidesOf(each, chat),
        ask,
        thread,
        chat,
        note,
        ...(raw(each.interaction) ? { interaction: interactionOf(each) } : {}),
        comment: by === null ? commentFromQuery(key ?? undefined) : null,
        by,
        ...(Object.hasOwn(each, "looked") ? { looked: lookedOf(each.looked) } : {}),
        topic: word(each.topic) ?? "",
        from: this.id(each.from) ?? "",
        waiting_on: this.id(each.waiting_on) ?? "",
        ...(each.progress === true ? { progress: true as const } : {}),
        since,
        ...(word(each.excerpt) === null ? {} : { excerpt: word(each.excerpt)! }),
        ...answeredOf(each),
        ...(timeOf(each.back_at) === null ? {} : { back_at: timeOf(each.back_at) }),
        due_at: timeOf(each.due_at),
        overdue: each.overdue === true,
        approval: each.approval === true,
        source: each.source === "comment" || each.source === "review" ? each.source : "mail",
        ...(Array.isArray(each.escalation) && each.escalation.length > 1 && each.escalation.every((name: unknown) => word(name) !== null)
          ? { escalation: each.escalation as string[], escalatedToMe: each.escalatedToMe === true } : {}),
        settles: each.source !== "review" && !(key ?? "").startsWith("lifecycle:"),
      };
    };
    return { ...page, ...(count(answer.escalationIn) > 0 ? { escalationIn: count(answer.escalationIn) } : {}), ...(count(answer.backIn) > 0 ? { backIn: count(answer.backIn) } : {}), you: list(answer.you, row), directs: list(answer.directs, row), team: list(answer.team, row), later: list(answer.later, row), counts: { you: count(counts.you), directs: count(counts.directs), team: count(counts.team), closed_new: count(counts.closed_new) } };
  }

  closed(value: unknown): ClosedPage {
    const { answer, page } = this.begin(value);
    if (!Array.isArray(answer.closed)) throw new NotMail("no closed asks");
    const row = (each: Raw): ClosedRow | null => {
      const [ask, thread, chat, note, at] = [word(each.ask), word(each.thread), word(each.chat), word(each.note), timeOf(each.at)];
      if (ask === null || at === null) return null;
      const [rule, again] = [raw(each.rule), raw(each.reopened)];
      return {
        ...this.sidesOf(each, chat),
        ask,
        thread,
        chat,
        note,
        comment: commentFromQuery(word(each.key) ?? undefined),
        topic: word(each.topic) ?? "",
        from: this.id(each.from) ?? "",
        source: each.source === "comment" || each.source === "review" ? each.source : "mail",
        at,
        closed_by: this.id(each.closed_by) ?? "",
        reason: word(each.reason),
        rule: rule === null || word(rule.name) === null ? null : { name: word(rule.name)!, path: word(rule.path), ...(rule.company === true ? { company: true } : {}) },
        reopened: again === null ? null : { by: this.id(again.by) ?? "", reason: word(again.reason) },
      };
    };
    return { ...page, closed: list(answer.closed, row) };
  }

  search(value: unknown): SearchPage {
    const { answer, page } = this.begin(value);
    if (!Array.isArray(answer.hits)) throw new NotMail("no hits");
    const hits = list(answer.hits, (each) => {
      const [thread, chat, message, at] = [word(each.thread), word(each.chat), word(each.message), timeOf(each.at)];
      if (thread === null || chat === null || message === null || at === null) return null;
      return { ...this.sidesOf(each, chat), thread, chat, message, at, from: this.id(each.from) ?? "", topic: word(each.topic) ?? "", snippet: word(each.snippet) ?? "" };
    });
    return { ...page, found: list(answer.found, this.party).filter((party) => party.id !== this.me), hits };
  }

  chatAt(value: unknown): ChatAt {
    const { answer, page } = this.begin(value);
    const [chat, note_id] = [word(answer.chat), word(answer.note_id)];
    if (chat === null || note_id === null) throw new NotMail("no chat");
    return { chat, note_id, with: this.sidesOf(answer, chat).with ?? this.sides(chat, page.people) };
  }

  /** What closing or answering asks came to, each for itself. */
  settled(value: unknown, otherwise: string): AsksDone {
    const answer = raw(value);
    if (answer?.ok !== true || !Array.isArray(answer.results)) return { ok: false, problem: (answer === null ? null : word(answer.problem)) ?? otherwise };
    const results = list(answer.results, (each): AskResult | null => {
      const ask = word(each.ask);
      if (ask === null) return null;
      const outcome = each.outcome === "closed" || each.outcome === "reopened" || each.outcome === "already" ? each.outcome : "refused";
      return { ask, outcome, ref: word(each.ref), told: each.told === true, problem: word(each.problem) };
    });
    return { ok: true, results };
  }

  /** What a send, a reply or a close came to. */
  sent(value: unknown, otherwise: string): Sent {
    const answer = raw(value);
    if (answer?.ok !== true) return { ok: false, problem: (answer === null ? null : word(answer.problem)) ?? otherwise };
    this.learn(answer);
    const [thread, chat] = [word(answer.thread), word(answer.chat)];
    if (thread === null || chat === null) return { ok: false, problem: otherwise };
    return { ok: true, thread, chat, at: timeOf(answer.at) ?? "", people: this.people(answer) };
  }
}
