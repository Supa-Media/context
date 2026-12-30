/** The five reads and the actions over the made-up mail, 50 at a time as the real ones are. */

import type { Ends } from "../data/ends";
import type { AskResult, AskRow, AsksDone, AsksPage, ChatRow, ChatSection, ChatsPage, ClosedRow, Handed, MailApi, MailFrame, MailLive, MailView, MessageRow, OneThread, PeopleMap, SavedMail, Sent } from "../data/types";
import { orderChats } from "../data/words";
import { newChatWith, newWith } from "../live/wire";
import { at, FAKE_NOW, FAKE_THREADS, type FakeThread } from "./mail";
import { FAKE_CLOSED } from "./closed";
import { BOSSES, chatOf, DIRECTS, ME, PEERS, PEOPLE, sidesOf as keySides } from "./people";
import { newGroupOf, nameFrom } from "../data/groups";
import type { Aside } from "../data/aside";

export interface FakeGroup {
  name: string;
  /** By id, the reader included where they are in it. */
  members: readonly string[];
}

export interface FakeMail {
  api: MailApi;
  live: MailLive;
  threads: FakeThread[];
  /** What a browser would have kept of it. */
  saved(): SavedMail;
  /** Send a frame, as the socket would. */
  push(frame: MailFrame): void;
  /** Mail arriving from someone else, with its frame. */
  arrive(thread: string, text: string, more?: Partial<MessageRow>): void;
  /** Each read asked for, in order. */
  asked: string[];
  now(): number;
}

/** Each made-up thread is a note of its own, named by its chat. */
export const noteOf = (each: Pick<FakeThread, "chat" | "thread">): string => `inbox/mail/direct/${each.chat}/${each.thread.split(":")[0]}.md`;

const page = <T>(rows: readonly T[], next: string | null | undefined, size: number) => {
  const from = next == null ? 0 : Number(next);
  return { rows: rows.slice(from, from + size), next: from + size < rows.length ? String(from + size) : null };
};

export function fakeMail({ threads: given = FAKE_THREADS, size = 50, wait = 0, now = () => FAKE_NOW, named = PEOPLE, directs: mine = DIRECTS, bosses = BOSSES, peers = PEERS, pins = [], filed = {}, titles = {}, closed: closedRows = FAKE_CLOSED, groups: grouped = {}, says = true, pages = [] }: { /** Asks of the reader made on a page, with no thread. */ pages?: readonly AskRow[]; /** False as a server from before four messages, which doesn't say who ends a thread. */ says?: boolean; threads?: readonly FakeThread[]; size?: number; wait?: number; now?: () => number; named?: PeopleMap; directs?: readonly string[]; bosses?: readonly string[]; peers?: readonly string[]; pins?: readonly string[]; /** The chats in a section, by its name. */ filed?: Readonly<Record<string, readonly string[]>>; titles?: Readonly<Record<string, string>>; closed?: readonly ClosedRow[]; groups?: Readonly<Record<string, FakeGroup>> } = {}): FakeMail {
  const threads = given.map((each) => ({ ...each, messages: [...each.messages] }));
  const shut = closedRows.map((each) => ({ ...each }));
  let closedSeen = at(9, 0);
  const groups: Record<string, FakeGroup> = { ...grouped };
  /** Everyone in a chat: a group's members as they are now, else the two its key names. */
  const sidesOf = (chat: string) => groups[chat]?.members ?? keySides(chat);
  const titleOf = (chat: string) => groups[chat]?.name ?? titles[chat] ?? null;
  const groupOf = (chat: string) => (groups[chat] === undefined ? {} : { group: { in: groups[chat].members.includes(ME) } });
  let pinned: { chat: string; filed?: string }[] = [...pins.map((chat) => ({ chat })), ...Object.entries(filed).flatMap(([name, chats]) => chats.map((chat) => ({ chat, filed: name })))];
  const ears = new Set<(frame: MailFrame) => void>();
  const asked: string[] = [];
  /** The chats and threads muted. */
  const hushed = new Set<string>();
  /** Those marked unread by hand, which are new though muted, until muted again. */
  const byHand = new Set<string>();
  const isNew = (each: FakeThread) => each.unread === true && (byHand.has(each.thread) || (!hushed.has(each.thread) && !hushed.has(each.chat)));
  const people: PeopleMap = {
    ...named,
    ...Object.fromEntries(threads.flatMap((each) => sidesOf(each.chat)).filter((id) => named[id] === undefined).map((id) => [id, { id, name: `Guest ${Number(id.replace(/\D/g, "")) + 1}`, seat: "Visitor", kind: "bot" as const }])),
  };
  const push = (frame: MailFrame) => ears.forEach((ear) => ear(frame));
  const answer = async <T>(name: string, value: () => T): Promise<T> => {
    asked.push(name);
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
    return value();
  };
  const last = (each: FakeThread) => each.messages[each.messages.length - 1]!;
  const askedAt = (each: FakeThread) => (each.answer !== undefined ? last(each) : (each.messages.filter((message) => message.kind === "ask").pop() ?? last(each))).at;
  const newest = (a: FakeThread, b: FakeThread) => last(b).at.localeCompare(last(a).at);
  const overdue = (each: FakeThread) => each.waiting_on !== null && each.due_at != null && Date.parse(each.due_at) < now();
  /** What the reader put off, and until when. */
  const off = new Map<string, number>();
  /** Whole topics put aside, until a time or until somebody writes. */
  const shelf = new Map<string, Aside>();
  const isDone = (each: FakeThread) => each.closed === true || shelf.get(each.thread) === "reply";
  const backOf = (each: FakeThread): number | null => {
    const until = shelf.get(each.thread) ?? off.get(`ob-${each.thread}`);
    return typeof until === "number" && until > now() ? until : null;
  };
  const isOff = (each: FakeThread) => each.waiting_on === ME && (off.get(`ob-${each.thread}`) ?? 0) > now();
  /** Those on a page that aren't settled. */
  let onPages = [...pages];
  // Preloaded team rows represent already escalated turns. Fresh answers start a new clock.
  const asks = () => threads.filter((each) => each.waiting_on !== null && each.closed !== true && !(each.waiting_on !== ME && last(each).from === ME && last(each).answer !== undefined));
  /** As `endsFor` in the gateway's `mailRows/reads.js` says it. */
  const endsOf = (each: FakeThread): Ends | null => {
    if (each.closed === true) return null;
    if (each.waiting_on === null) return "done";
    if (each.waiting_on === ME) return each.answer === undefined ? "cant" : "accept";
    const asker = (each.messages.findLast((message) => message.kind === "ask") ?? each.messages[0]!).from;
    return each.answer === undefined && asker === ME ? "take_back" : null;
  };
  const rowOf = (each: FakeThread): OneThread => ({
    ...(says ? { ends: endsOf(each) } : {}),
    ...(each.answer === undefined || each.closed === true ? {} : { answer: each.answer }),
    thread: each.thread,
    chat: each.chat,
    title: titleOf(each.chat),
    ...groupOf(each.chat),
    note: noteOf(each),
    may_close: sidesOf(each.chat).includes(ME),
    topic: each.topic,
    state: each.closed === true ? "closed" : each.waiting_on !== null ? "waiting" : "open",
    waiting_on: each.closed === true ? null : each.waiting_on,
    ...(each.progress === true ? { progress: true as const } : {}),
    since: each.waiting_on === null ? null : askedAt(each),
    last_at: last(each).at,
    last_from: last(each).from,
    last_app: last(each).app ?? null,
    excerpt: last(each).text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*/g, "").replace(/\s+/g, " ").slice(0, 160),
    count: each.messages.length,
    unread: isNew(each),
    ...(hushed.has(each.thread) ? { muted: true as const } : {}),
    ...(each.closed !== true && isDone(each) ? { archived: true as const } : {}),
    ...(backOf(each) === null ? {} : { back_at: new Date(backOf(each)!).toISOString() }),
    closed_by: each.closed === true ? (each.closed_by ?? null) : null,
    reason: null,
  });
  const sidesIn = (chat: string) => ({ title: titleOf(chat), ...groupOf(chat), with: sidesOf(chat).filter((id) => id !== ME).map((id) => people[id]!) });
  const askOf = (each: FakeThread): AskRow => ({
    note: noteOf(each),
    ask: `ob-${each.thread}`,
    thread: each.thread,
    chat: each.chat,
    ...sidesIn(each.chat),
    topic: each.topic,
    excerpt: last(each).text.split("\n")[0]!,
    from: last(each).from,
    waiting_on: each.waiting_on!,
    ...(each.answer === undefined ? {} : { answer: each.answer }),
    ...(each.progress === true ? { progress: true as const } : {}),
    since: askedAt(each),
    due_at: each.due_at ?? null,
    overdue: overdue(each),
    approval: each.approval === true || each.source === "review",
    source: each.source ?? "mail",
    ...(each.looked === undefined ? {} : { looked: each.looked }),
  });
  const counts = () => {
    const all = asks();
    const mineNow = all.filter((each) => each.waiting_on === ME).length;
    const you = mineNow - all.filter(isOff).length + onPages.length;
    const directs = all.filter((each) => mine.includes(each.waiting_on!)).length;
    return { you, directs, team: all.length - mineNow - directs, closed_new: shut.filter((each) => each.at > closedSeen).length };
  };
  const put = (each: FakeThread, message: Omit<MessageRow, "message">) => {
    shelf.delete(each.thread);
    each.messages.push({ ...message, message: `${each.thread.split(":")[0]}:${message.at}:${each.messages.length}` });
  };
  const sentAt = () => new Date(now()).toISOString();
  /** Who each settled ask was on, for opening it again. */
  const owed = new Map<string, string | null>();
  /** One ask ended by `end`, as the gateway answers it. */
  const settled = (ask: string, end: (held: FakeThread) => void): AskResult => {
    if (onPages.some((each) => each.ask === ask)) {
      onPages = onPages.filter((each) => each.ask !== ask);
      return { ask, outcome: "closed", ref: ask, told: true, problem: null };
    }
    const held = threads.find((each) => `ob-${each.thread}` === ask);
    if (held === undefined) return { ask, outcome: "refused", ref: null, told: false, problem: "That ask isn't here any more, or you can't open it." };
    if (held.waiting_on === null) return { ask, outcome: "already", ref: ask, told: false, problem: null };
    owed.set(ask, held.waiting_on);
    held.waiting_on = null;
    end(held);
    return { ask, outcome: "closed", ref: ask, told: true, problem: null };
  };

  /** The reader's words to whoever the ask is with, who it waits on now: their answer, or with null the ask again. */
  const answered = (held: FakeThread, answer: "done" | "cant" | null, text: string): void => {
    const to = sidesOf(held.chat).find((id) => id !== ME)!;
    held.waiting_on = to;
    held.answer = answer ?? undefined;
    put(held, { at: sentAt(), from: ME, to, kind: answer === null ? "ask" : "reply", ...(answer === null ? {} : { answer }), text, reply_to: last(held).message });
  };

  const sectionOf = (id: string): ChatSection => (mine.includes(id) ? "directs" : bosses.includes(id) ? "bosses" : peers.includes(id) ? "peers" : "others");
  const rowsIn = (view: MailView): ChatRow[] => {
    const byChat = new Map<string, FakeThread[]>();
    for (const each of [...threads].sort(newest)) {
      if (sidesOf(each.chat).includes(ME) !== (view === "inbox")) continue;
      byChat.set(each.chat, [...(byChat.get(each.chat) ?? []), each]);
    }
    return [...byChat].map(([chat, held]): ChatRow => {
      const sides = sidesOf(chat).filter((id) => id !== ME);
      const late = held.find(overdue);
      return {
        chat,
        with: sides.map((id) => people[id]!),
        note: noteOf(held[0]!),
        title: titleOf(chat),
        ...groupOf(chat),
        section: groups[chat] === undefined && sides.length === 1 ? sectionOf(sides[0]!) : "others",
        last_at: last(held[0]!).at,
        waiting_on_you: held.some((each) => each.waiting_on === ME && !isOff(each) && each.closed !== true),
        overdue: view === "team" && late !== undefined,
        waiting_on: late?.waiting_on ?? null,
        ...(hushed.has(chat) ? { muted: true as const } : {}),
        unread: held.some((each) => isNew(each) && !isDone(each)),
        unread_count: held.filter((each) => isNew(each) && !isDone(each)).length,
      };
    });
  };
  const chats = (view: MailView, next?: string | null): ChatsPage => {
    const rows = rowsIn(view);
    const cut = page(rows, next, size);
    if (view === "team" || next != null) return { chats: cut.rows, next: cut.next, people };
    // The bosses and peers there is no mail with yet, as the server adds them.
    const quiet = [...bosses, ...peers].filter((id) => people[id] !== undefined && !rows.some((row) => row.with.length === 1 && row.with[0]!.id === id)).map((id): ChatRow => ({ chat: newChatWith(id), with: [people[id]!], title: null, section: sectionOf(id), note: null, last_at: "", waiting_on_you: false, overdue: false, waiting_on: null, unread: false }));
    const all = [...rows, ...quiet, ...rowsIn("team")];
    return { chats: [...cut.rows, ...quiet], pinned: pinned.flatMap((pin) => all.filter((row) => row.chat === pin.chat).map((row) => ({ ...row, ...pin }))), next: cut.next, people };
  };
  const asksNow = (): AsksPage => {
    const all = asks();
    const you = [...onPages, ...all.filter((each) => each.waiting_on === ME && !isOff(each)).map(askOf)];
    const later = all.filter(isOff).map((each) => ({ ...askOf(each), back_at: new Date(off.get(`ob-${each.thread}`)!).toISOString() }));
    const directs = all.filter((each) => mine.includes(each.waiting_on!)).map(askOf);
    const team = all.filter((each) => each.waiting_on !== ME && !mine.includes(each.waiting_on!)).map(askOf);
    return { you, directs, team, later, counts: counts(), next: null, people };
  };
  const threadsOf = (chat: string, closed: boolean, next?: string | null, q = "") => {
    const mine = threads.filter((each) => each.chat === chat).sort(newest);
    const cut = page(mine.filter((each) => isDone(each) === closed && (q === "" || [each.topic, ...each.messages.map((message) => message.text)].some((words) => words.toLowerCase().includes(q.toLowerCase())))).map(rowOf), next, size);
    return { threads: cut.rows, next: cut.next, closed_count: mine.filter(isDone).length, people };
  };
  const api: MailApi = {
    chats: (view, next) => answer(`chats:${view}${next ? `:${next}` : ""}`, () => chats(view, next)),
    threads: (chat, { closed = false, q, next } = {}) =>
      answer(`threads:${chat}${closed ? ":closed" : ""}${q === undefined ? "" : `:${q}`}${next ? `:${next}` : ""}`, () => threadsOf(chat, closed, next, q)),
    several: (chats) => answer(`several:${chats.join(",")}`, () => Object.fromEntries(chats.map((chat) => [chat, threadsOf(chat, false)]))),
    thread: (thread, next) =>
      answer(`thread:${thread}${next ? `:${next}` : ""}`, () => {
        const held = threads.find((each) => each.thread === thread);
        if (held === undefined) throw new Error("not found");
        const cut = page([...held.messages].reverse(), next, size);
        return { thread: rowOf(held), messages: cut.rows, next: cut.next, people };
      }),
    asks: () => answer("asks", asksNow),
    search: (q) =>
      answer(`search:${q}`, () => {
        const want = q.trim().toLowerCase();
        const found = Object.values(named).filter((each) => each.id !== ME && `${each.name} ${each.seat}`.toLowerCase().includes(want)).sort((a, b) => a.name.localeCompare(b.name));
        const hits =
          want.length < 2
            ? []
            : threads.flatMap((each) =>
                each.messages
                  .filter((message) => `${each.topic} ${message.text}`.toLowerCase().includes(want))
                  .map((message) => ({
                    thread: each.thread,
                    chat: each.chat,
                    ...sidesIn(each.chat),
                    message: message.message,
                    at: message.at,
                    from: message.from,
                    topic: each.topic,
                    snippet: message.text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*/g, "").replace(/\s+/g, " "),
                  })),
              );
        return { found, hits, next: null, people };
      }),
    chat: (at) =>
      answer(`chat:${at}`, () => {
        const held = threads.find((each) => noteOf(each) === at);
        return held === undefined ? null : { chat: held.chat, note_id: held.thread.split(":")[0]!, with: sidesIn(held.chat).with };
      }),
    seen: (thread, when) =>
      answer(`seen:${thread}`, () => {
        if (thread === "closed") closedSeen = when;
        const held = threads.find((each) => each.thread === thread);
        byHand.delete(thread);
        if (held) held.unread = false;
      }),
    mute: ({ chat, thread }, on) =>
      answer(`${on ? "mute" : "unmute"}:${thread ?? chat}`, () => {
        if (on) for (const each of threads) if (thread === undefined ? each.chat === chat : each.thread === thread) byHand.delete(each.thread);
        if (on) hushed.add(thread ?? chat);
        else hushed.delete(thread ?? chat);
        return null;
      }),
    unread: (thread) =>
      answer(`unread:${thread}`, () => {
        const held = threads.find((each) => each.thread === thread);
        byHand.add(thread);
        if (held) held.unread = true;
        return null;
      }),
    pin: (chat, on, section) =>
      answer(`${on ? "pin" : "unpin"}:${chat}${section === undefined ? "" : `:${section}`}`, () => {
        pinned = [...pinned.filter((each) => each.chat !== chat), ...(on ? [{ chat, ...(section === undefined ? {} : { filed: section }) }] : [])];
        return null;
      }),
    start: ({ chat: asked, topic, text, asks = [] }) =>
      answer("start", (): Sent => {
        if (topic === "" || text === "") return { ok: false, problem: "Mail needs a subject and a message." };
        const picked = newGroupOf(asked);
        const other = newWith(asked);
        const chat = picked === null ? (other === null ? asked : chatOf(ME, other)) : `group-${Object.keys(groups).length + 1}`;
        if (picked !== null) {
          if (Object.values(groups).some((each) => each.name === picked.name)) return { ok: false, problem: "There's already a group with that name. Pick another name." };
          groups[chat] = { name: picked.name || nameFrom(picked.with), members: [...picked.with.map((each) => each.id), ME] };
        }
        const at = sentAt();
        const thread = `doc-new${threads.length}:t_new${threads.length}`;
        const to = sidesOf(chat).find((id) => id !== ME) ?? ME;
        const made: FakeThread = { thread, chat, topic, waiting_on: asks[0] ?? null, messages: [] };
        put(made, { at, from: ME, to: asks[0] ?? to, kind: asks.length > 0 ? "ask" : "note", text, reply_to: null });
        threads.push(made);
        for (const also of asks.slice(1)) {
          const more: FakeThread = { thread: `doc-new${threads.length}:t_new${threads.length}`, chat, topic: `${topic} · ${also}`, waiting_on: also, messages: [] };
          put(more, { at, from: ME, to: also, kind: "ask", text, reply_to: null });
          threads.push(more);
        }
        return { ok: true, thread, chat, at };
      }),
    reply: ({ thread, text, to, update, cant }) =>
      answer("reply", (): Sent => {
        const held = threads.find((each) => each.thread === thread);
        if (held === undefined) return { ok: false, problem: "This thread is gone." };
        const at = sentAt();
        const other = to ?? last(held).from;
        const owed = held.waiting_on === ME && held.answer === undefined;
        if (update !== true) {
          // Asked again, a question to somebody, or the reader's own answer, which waits to be accepted where it is a can't.
          held.waiting_on = cant === true || held.answer !== undefined || (to !== undefined && !owed) ? other : held.waiting_on === ME ? null : held.waiting_on;
          held.answer = cant === true ? "cant" : undefined;
          held.closed = false;
          held.closed_by = null;
        }
        put(held, { at, from: ME, to: update === true ? "everyone" : (to ?? sidesOf(held.chat).find((id) => id !== ME)!), kind: update === true ? "ack" : to !== undefined && !owed ? "ask" : "reply", ...(cant === true ? { answer: "cant" as const } : {}), text, reply_to: last(held).message });
        return { ok: true, thread, chat: held.chat, at };
      }),
    group: (chat, { name, add = [], remove = [] }) =>
      answer("group", () => {
        const held = groups[chat];
        if (held === undefined) return "That conversation isn't here any more, or you can't open it.";
        groups[chat] = { name: name ?? held.name, members: [...held.members, ...add].filter((each) => !remove.includes(each)) };
        return null;
      }),
    close: (thread) =>
      answer("close", () => {
        const held = threads.find((each) => each.thread === thread);
        if (held === undefined) return "This thread is gone.";
        put(held, { at: sentAt(), from: ME, to: "everyone", kind: "close", text: held.answer !== undefined ? "Accepted" : held.waiting_on !== null && held.waiting_on !== ME ? "Taken back" : "closed", reply_to: null });
        held.closed = true;
        held.closed_by = ME;
        held.waiting_on = null;
        held.answer = undefined;
        return null;
      }),
    hand: ({ thread, chat: asked, name }) =>
      answer("hand", (): Handed => {
        const held = threads.find((each) => each.thread === thread);
        if (held === undefined) return { ok: false, problem: "That conversation isn't here any more, or you can't open it." };
        const chat = chatOf(ME, newWith(asked) ?? asked.split("--").find((id) => id !== ME)!);
        const at = sentAt();
        const to = sidesOf(chat).find((id) => id !== ME)!;
        const made: FakeThread = { thread: `doc-new${threads.length}:t_new${threads.length}`, chat, topic: held.topic, waiting_on: to, messages: [] };
        put(made, { at, from: ME, to, kind: "ask", text: "I'm handing you this topic. Please read all of it first, then take it from here and answer whoever is waiting.", reply_to: null });
        threads.push(made);
        put(held, { at, from: ME, to: sidesOf(held.chat).find((id) => id !== ME)!, kind: "close", text: `Handed to ${name} (answer: https://app.example/mail/harbor/${noteOf(made)}?thread=${made.thread.split(":")[1]})`, reply_to: null });
        Object.assign(held, { closed: true, closed_by: ME, waiting_on: null });
        return { ok: true, chat };
      }),
    closed: (next) =>
      answer(`closed${next ? `:${next}` : ""}`, () => {
        const cut = page(shut, next, size);
        return { closed: cut.rows, next: cut.next, people };
      }),
    reopenAsks: (asks) =>
      answer(`reopen:${asks.join(",")}`, (): AsksDone => ({
        ok: true,
        results: asks.map((ask) => {
          const row = shut.find((each) => each.ask === ask);
          if (row !== undefined) {
            row.reopened = { by: ME, reason: null };
            return { ask, outcome: "reopened", ref: ask, told: true, problem: null };
          }
          const held = threads.find((each) => `ob-${each.thread}` === ask);
          if (held !== undefined) Object.assign(held, { closed: false, closed_by: null, waiting_on: owed.get(ask) ?? ME });
          return { ask, outcome: held === undefined ? "refused" : "reopened", ref: ask, told: held !== undefined, problem: held === undefined ? "That ask isn’t here any more." : null };
        }),
      })),
    aside: (which, until, shown) =>
      answer(`aside:${which.join(",")}:${until}`, () => {
        for (const [at, thread] of which.entries()) {
          const held = threads.find((each) => each.thread === thread);
          if (until !== null && held !== undefined && last(held).from !== ME && Date.parse(last(held).at) > (shown?.[at] ?? Infinity)) continue;
          if (until === null) shelf.delete(thread);
          else shelf.set(thread, until);
          if (typeof until === "number") off.set(`ob-${thread}`, until);
          else off.delete(`ob-${thread}`);
        }
        return null;
      }),
    later: (asks, until) =>
      answer("later", () => {
        for (const ask of asks) shelf.delete(ask.replace(/^ob-/, ""));
        for (const ask of asks) if (until === null) off.delete(ask);
          else off.set(ask, until);
        return null;
      }),
    closeAsks: (asks, reason, cant) =>
      answer("closeAsks", (): AsksDone => ({
        ok: true,
        results: asks.map((ask) => settled(ask, (held) => {
          if (cant === true) return answered(held, "cant", reason);
          held.closed = true;
          held.closed_by = ME;
          put(held, { at: sentAt(), from: ME, to: sidesOf(held.chat).find((id) => id !== ME)!, kind: "close", text: reason, reply_to: null });
        })),
      })),
    answerAsk: (ask, text) =>
      answer("answerAsk", (): AsksDone => ({
        ok: true,
        results: [settled(ask, (held) => answered(held, held.answer === undefined ? "done" : null, text))],
      })),
  };

  return {
    api,
    threads,
    saved: () => ({ chats: { inbox: orderChats(chats("inbox").chats), team: orderChats(chats("team").chats) }, pins: chats("inbox").pinned, asks: asksNow(), people }),
    push,
    asked,
    now,
    live: (hear) => {
      ears.add(hear);
      return () => ears.delete(hear);
    },
    arrive: (thread, text, more = {}) => {
      const held = threads.find((each) => each.thread === thread)!;
      const from = sidesOf(held.chat).find((id) => id !== ME)!;
      const at = new Date(now() + held.messages.length * 1000).toISOString();
      put(held, { at, from, to: ME, kind: "note", text, reply_to: null, ...more });
      held.unread = true;
      push({ t: "mail", chat: held.chat, thread, at, what: "message" });
    },
  };
}
