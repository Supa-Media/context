/**
 * What Agent Mail holds while it is open: each read's rows, 50 at a time, and how a live frame changes them. No React,
 * so its rules are tested without a screen. `useMailStore` draws from it.
 *
 * A frame only names a thread. The words come from a read, where the server checks who is asking.
 */

import type { AskResult, AskRow, AsksDone, AsksPage, ChatRow, MailApi, MailFrame, MailLive, MailView, MessageRow, OneThread, PeopleMap, SavedPort, Sent, ThreadRow } from "./types";
import { join, keepOrder, orderChats } from "./words";

/** How often the page asks when nothing pushes to it. */
export const POLL_MS = 2 * 60_000;
/** The most asks one call closes. */
const AT_ONCE = 50;
/** The parts of the Asks list. */
type Section = "you" | "directs" | "team";
const SECTIONS: readonly Section[] = ["you", "directs", "team"];
const each = <T>(of: (section: Section) => T): Record<Section, T> => ({ you: of("you"), directs: of("directs"), team: of("team") });

/** One list, as far as it has been read. `rows` is null until something is known. */
export interface Listed<T> {
  rows: T[] | null;
  next: string | null;
  loading: boolean;
  /** The last read of it did not answer. What was there stays. */
  failed: boolean;
}
const nothing = <T>(): Listed<T> => ({ rows: null, next: null, loading: false, failed: false });

export interface ChatThreads {
  open: Listed<ThreadRow>;
  closed: Listed<ThreadRow>;
  closedCount: number;
  /** Threads begun offline, where the open ones have not been read (`outgoing.ts`). */
  unsent?: ThreadRow[];
}
export interface HeldThread extends Listed<MessageRow> {
  thread: OneThread | null;
  /** The first message that arrived while it was open, and how many. */
  fresh: { from: string; count: number } | null;
  /** What was written offline, where the thread has not been read (`outgoing.ts`). */
  unsent?: MessageRow[];
}
export type HeldAsks = Listed<AskRow> & { sections: Pick<AsksPage, "you" | "directs" | "team"> | null; counts: AsksPage["counts"] | null };

export interface MailState {
  people: PeopleMap;
  chats: Record<MailView, Listed<ChatRow>>;
  asks: HeldAsks;
  threads: Readonly<Record<string, ChatThreads>>;
  mail: Readonly<Record<string, HeldThread>>;
  /** The saved copy is showing and the current one is on its way. */
  updating: boolean;
}

const chatKey = (row: ChatRow) => row.chat;
const threadKey = (row: ThreadRow) => row.thread;
const messageKey = (row: MessageRow) => row.message;
const askKey = (row: AskRow) => row.ask;
const byTime = (rows: readonly MessageRow[]) => [...rows].sort((a, b) => a.at.localeCompare(b.at));

export class MailStore {
  private state: MailState;
  private readonly listeners = new Set<() => void>();
  private stopLive: (() => void) | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;
  /** The thread on screen, whose new messages land at its end. */
  private watching: string | null = null;
  /** Asks taken out of the list while their close is on its way. */
  private readonly leaving = new Set<string>();
  /** Someone's pointer or scroll is on the list, so its rows keep their places. */
  private held = false;
  /** Something arrived while it was held, so the order is behind. */
  private behind = false;
  /** Each read's latest ask: an older answer landing late is dropped. */
  private readonly turn = new Map<string, number>();
  /** The reads a live frame has started and not had back, and whether another frame has come since (`joined`). */
  private readonly running = new Map<string, boolean>();

  constructor(
    private readonly api: MailApi,
    private readonly live: MailLive | null,
    private readonly saved: SavedPort | null,
    private readonly me: string,
  ) {
    const kept = saved?.read() ?? null;
    const from = <T>(rows: T[] | undefined): Listed<T> => ({ ...nothing<T>(), rows: rows ?? null });
    this.state = {
      people: kept?.people ?? {},
      chats: { inbox: from(kept?.chats.inbox), team: from(kept?.chats.team) },
      asks: {
        ...nothing<AskRow>(),
        sections: kept?.asks === undefined ? null : { you: kept.asks.you, directs: kept.asks.directs, team: kept.asks.team },
        counts: kept?.asks?.counts ?? null,
      },
      threads: {},
      mail: {},
      updating: kept !== null,
    };
  }

  get = (): MailState => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private set(change: Partial<MailState>): void {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }
  private meet(people: PeopleMap | undefined): PeopleMap {
    return people === undefined ? this.state.people : { ...this.state.people, ...people };
  }
  /** Whether this answer is still the newest one asked for. */
  private asking(name: string): () => boolean {
    const mine = (this.turn.get(name) ?? 0) + 1;
    this.turn.set(name, mine);
    return () => this.turn.get(name) === mine;
  }

  /** Read what the page opens on, and listen. Answers how to stop. */
  open(): () => void {
    const opened = new Date().toISOString();
    void Promise.all([this.readChats("inbox", { opened }), this.readAsks()]).then(() => {
      this.set({ updating: false });
      this.keep();
    });
    this.stopLive = this.live?.((frame) => this.hear(frame)) ?? null;
    if (this.live === null) this.pollInstead();
    return () => {
      this.stopLive?.();
      this.stopLive = null;
      this.stopPoll();
      this.running.clear();
      // Reads still on their way land nowhere.
      for (const [name, turn] of this.turn) this.turn.set(name, turn + 1);
    };
  }

  private keep(): void {
    const { chats, asks, people } = this.state;
    if (chats.inbox.failed || asks.failed) return;
    this.saved?.keep({
      chats: { inbox: chats.inbox.rows ?? undefined, team: chats.team.rows ?? undefined },
      asks: asks.sections === null || asks.counts === null ? undefined : { ...asks.sections, counts: asks.counts },
      people,
    });
  }

  private stopPoll(): void {
    if (this.poll !== null) clearInterval(this.poll);
    this.poll = null;
  }
  private pollInstead(): void {
    if (this.poll === null) this.poll = setInterval(() => this.refresh(), POLL_MS);
  }

  /** Everything on screen, asked for again: after a dropped connection, or on a poll. */
  refresh(): void {
    void this.readChats("inbox", { live: true });
    if (this.state.chats.team.rows !== null) void this.readChats("team", { live: true });
    void this.readAsks();
    if (this.watching !== null) {
      const held = this.state.mail[this.watching];
      if (held?.thread) void this.readThreads(held.thread.chat);
      void this.readThread(this.watching, true);
    }
  }

  /**
   * A read a live frame asks for: at once, and once more after it if any more came meanwhile. Messages often arrive
   * together, and one read each would be a dozen of the same list, all but the last thrown away.
   */
  private async joined(name: string, read: () => Promise<void>): Promise<void> {
    if (this.running.has(name)) {
      this.running.set(name, true);
      return;
    }
    do {
      this.running.set(name, false);
      await read();
    } while (this.running.get(name) === true);
    this.running.delete(name);
  }

  hear(frame: MailFrame): void {
    if (frame.t === "asks") {
      this.set({ asks: { ...this.state.asks, counts: frame.counts } });
      void this.joined("asks", () => this.readAsks());
    } else if (frame.t === "back") {
      this.stopPoll();
      this.refresh();
    }
    else if (frame.t === "not_served") this.pollInstead();
    else {
      const { chat, thread } = frame;
      void this.joined("inbox", () => this.readChats("inbox", { live: true }));
      if (this.state.chats.team.rows !== null) void this.joined("team", () => this.readChats("team", { live: true }));
      if (this.state.threads[chat] !== undefined) void this.joined(`threads:${chat}`, () => this.readThreads(chat));
      if (thread === this.watching) void this.joined(`thread:${thread}`, () => this.readThread(thread, true));
      // A thread read earlier and changed since is read again when it is opened.
      else if (this.state.mail[thread] !== undefined) this.forget(thread);
    }
  }
  private forget(thread: string): void {
    const { [thread]: _gone, ...mail } = this.state.mail;
    this.set({ mail });
  }

  /** `true` while a pointer or a scroll is on the list; letting go puts the rows in order. */
  hold(held: boolean): void {
    if (this.held === held) return;
    this.held = held;
    if (held || !this.behind) return;
    this.behind = false;
    for (const view of ["inbox", "team"] as const) {
      const { rows } = this.state.chats[view];
      if (rows !== null) this.setChats(view, { rows: orderChats(rows) });
    }
  }

  private setChats(view: MailView, change: Partial<Listed<ChatRow>>): void {
    this.set({ chats: { ...this.state.chats, [view]: { ...this.state.chats[view], ...change } } });
  }

  async readChats(view: MailView, { live = false, opened }: { live?: boolean; opened?: string } = {}): Promise<void> {
    const current = this.asking(`chats:${view}`);
    this.setChats(view, { loading: true, failed: false });
    try {
      const page = await this.api.chats(view);
      if (!current()) return;
      // Someone's first opening ever: what came before it is read, so only mail from now on shows as new.
      if (page.first === true && opened !== undefined) void this.api.seen("all", opened).catch(() => {});
      const had = this.state.chats[view].rows;
      const fresh = orderChats(page.chats);
      // Rows past the first page were read by scrolling; the first page alone must not take them away.
      const deeper = had !== null && had.length > page.chats.length && page.next !== null;
      // Every report with no mail yet comes with the first page, so one that isn't there now has mail.
      const all = deeper ? join(fresh, had.filter((each) => each.last_at !== ""), chatKey) : fresh;
      const rows = had === null || (live && !this.held) ? (live && deeper ? orderChats(all) : all) : keepOrder(had, all, chatKey);
      if (live && this.held) this.behind = true;
      this.set({ people: this.meet(page.people) });
      this.setChats(view, { rows, next: deeper ? this.state.chats[view].next : page.next, loading: false });
    } catch {
      if (current()) this.setChats(view, { loading: false, failed: true });
    }
  }

  async moreChats(view: MailView): Promise<void> {
    const list = this.state.chats[view];
    if (list.loading || list.next === null) return;
    const current = this.asking(`chats:${view}`);
    this.setChats(view, { loading: true });
    try {
      const page = await this.api.chats(view, list.next);
      if (!current()) return;
      this.set({ people: this.meet(page.people) });
      this.setChats(view, { rows: join(this.state.chats[view].rows ?? [], page.chats, chatKey), next: page.next, loading: false });
    } catch {
      if (current()) this.setChats(view, { loading: false, failed: true });
    }
  }

  async readAsks(more = false): Promise<void> {
    const had = this.state.asks;
    if (more && (had.loading || had.next === null)) return;
    const current = this.asking("asks");
    this.set({ asks: { ...this.state.asks, loading: true, failed: false } });
    try {
      const page = await this.api.asks(more ? had.next : null);
      if (!current()) return;
      const old = this.state.asks.sections;
      // One on its way out is still in what the server reads until its close lands.
      const staying = each((of) => page[of].filter((row) => !this.leaving.has(row.ask)));
      const put = (of: Section) => (more && old !== null ? join(old[of], staying[of], askKey) : staying[of]);
      this.set({
        people: this.meet(page.people),
        asks: { ...this.state.asks, sections: each(put), counts: { ...page.counts, ...each((of) => Math.max(0, page.counts[of] - (page[of].length - staying[of].length))) }, next: page.next, loading: false },
      });
    } catch {
      if (current()) this.set({ asks: { ...this.state.asks, loading: false, failed: true } });
    }
  }

  private setThreads(chat: string, change: (had: ChatThreads) => ChatThreads): void {
    const had = this.state.threads[chat] ?? { open: nothing<ThreadRow>(), closed: nothing<ThreadRow>(), closedCount: 0 };
    this.set({ threads: { ...this.state.threads, [chat]: change(had) } });
  }

  async readThreads(chat: string, { more = false }: { more?: boolean } = {}): Promise<void> {
    const list = this.state.threads[chat]?.open;
    if (more && (list === undefined || list.loading || list.next === null)) return;
    const current = this.asking(`threads:${chat}`);
    this.setThreads(chat, (had) => ({ ...had, open: { ...had.open, loading: true, failed: false } }));
    try {
      const page = await this.api.threads(chat, { next: more ? list!.next : null });
      if (!current()) return;
      this.set({ people: this.meet(page.people) });
      this.setThreads(chat, (had) => ({
        ...had,
        closedCount: page.closed_count,
        open: { ...had.open, rows: more ? join(had.open.rows ?? [], page.threads, threadKey) : page.threads, next: page.next, loading: false },
      }));
      // The closed ones on screen changed with them: one just closed, or a reply opened one again.
      if (!more && this.state.threads[chat]?.closed.rows != null) void this.readClosed(chat);
    } catch {
      if (current()) this.setThreads(chat, (had) => ({ ...had, open: { ...had.open, loading: false, failed: true } }));
    }
  }

  async readClosed(chat: string, { more = false }: { more?: boolean } = {}): Promise<void> {
    const list = this.state.threads[chat]?.closed;
    if (more && (list === undefined || list.loading || list.next === null)) return;
    const current = this.asking(`closed:${chat}`);
    this.setThreads(chat, (had) => ({ ...had, closed: { ...had.closed, loading: true, failed: false } }));
    try {
      const page = await this.api.threads(chat, { closed: true, next: more ? list!.next : null });
      if (!current()) return;
      this.set({ people: this.meet(page.people) });
      this.setThreads(chat, (had) => ({
        ...had,
        closed: { ...had.closed, rows: more ? join(had.closed.rows ?? [], page.threads, threadKey) : page.threads, next: page.next, loading: false },
      }));
    } catch {
      if (current()) this.setThreads(chat, (had) => ({ ...had, closed: { ...had.closed, loading: false, failed: true } }));
    }
  }

  private setMail(thread: string, change: (had: HeldThread) => HeldThread): void {
    const had = this.state.mail[thread] ?? { ...nothing<MessageRow>(), thread: null, fresh: null };
    this.set({ mail: { ...this.state.mail, [thread]: change(had) } });
  }

  /** The thread on screen, or null. Opening one reads it; what it said was new last time is not new now. */
  watch(thread: string | null): void {
    if (this.watching === thread) return;
    this.watching = thread;
    if (thread === null) return;
    if (this.state.mail[thread]?.fresh) this.setMail(thread, (had) => ({ ...had, fresh: null }));
    void this.readThread(thread, false);
  }

  /** `arriving`: it is on screen, so what is new is counted. */
  private async readThread(thread: string, arriving: boolean): Promise<void> {
    const current = this.asking(`thread:${thread}`);
    this.setMail(thread, (had) => ({ ...had, loading: true, failed: false }));
    try {
      const page = await this.api.thread(thread);
      if (!current()) return;
      this.set({ people: this.meet(page.people) });
      this.setMail(thread, (had) => {
        const known = new Set((had.rows ?? []).map(messageKey));
        const landed = byTime(page.messages.filter((each) => !known.has(each.message)));
        const theirs = arriving && had.rows !== null ? landed.filter((each) => each.from !== this.me) : [];
        const fresh = theirs.length === 0 ? had.fresh : { from: had.fresh?.from ?? theirs[0]!.message, count: (had.fresh?.count ?? 0) + theirs.length };
        // A gap: more arrived than one page holds. Start from the new page, whose own `next` reaches the rest.
        const gap = had.rows !== null && known.size > 0 && page.next !== null && landed.length === page.messages.length;
        const kept = gap || had.rows === null ? [] : had.rows;
        return {
          thread: page.thread,
          rows: byTime(join(page.messages, kept, messageKey)),
          next: kept.length > 0 ? had.next : page.next,
          loading: false,
          failed: false,
          fresh: gap ? null : fresh,
        };
      });
      if (!arriving) this.saw(thread);
    } catch {
      if (current()) this.setMail(thread, (had) => ({ ...had, loading: false, failed: true }));
    }
  }
  retryThread(thread: string): void {
    void this.readThread(thread, false);
  }

  /** The older messages above the ones shown. */
  async olderMail(thread: string): Promise<void> {
    const held = this.state.mail[thread];
    if (held === undefined || held.loading || held.next === null) return;
    const current = this.asking(`thread:${thread}`);
    this.setMail(thread, (had) => ({ ...had, loading: true }));
    try {
      const page = await this.api.thread(thread, held.next);
      if (!current()) return;
      this.set({ people: this.meet(page.people) });
      this.setMail(thread, (had) => ({ ...had, rows: byTime(join(had.rows ?? [], page.messages, messageKey)), next: page.next, loading: false }));
    } catch {
      if (current()) this.setMail(thread, (had) => ({ ...had, loading: false, failed: true }));
    }
  }

  /** The reader has reached the end of a thread, so it is read. */
  saw(thread: string): void {
    const held = this.state.mail[thread];
    const last = held?.rows?.[held.rows.length - 1];
    if (!held?.thread || last === undefined) return;
    const { chat } = held.thread;
    const rows = this.state.threads[chat];
    const wasUnread = held.thread.unread || rows?.open.rows?.some((each) => each.thread === thread && each.unread) === true;
    if (!wasUnread) return;
    void this.api.seen(thread, last.at).catch(() => {});
    const read = <T extends ThreadRow>(each: T): T => (each.thread === thread ? { ...each, unread: false } : each);
    this.setMail(thread, (had) => ({ ...had, thread: had.thread === null ? null : read(had.thread) }));
    if (rows === undefined) return;
    const open = (rows.open.rows ?? []).map(read);
    if (rows.open.rows !== null) this.setThreads(chat, (had) => ({ ...had, open: { ...had.open, rows: open } }));
    if (rows.open.next !== null || open.some((each) => each.unread)) return;
    for (const view of ["inbox", "team"] as const) {
      const list = this.state.chats[view].rows;
      if (list !== null) this.setChats(view, { rows: list.map((each) => (each.chat === chat ? { ...each, unread: false } : each)) });
    }
  }

  private async after(sent: Sent): Promise<Sent> {
    if (!sent.ok) return sent;
    this.set({ people: this.meet(sent.people) });
    await Promise.all([this.readThread(sent.thread, true), this.readThreads(sent.chat), this.readChats("inbox", { live: true }), this.readAsks()]);
    return { ...sent, chat: await this.chatRead(sent.thread, sent.chat) };
  }
  /**
   * The chat a thread was read back in. A send answers with the note it landed in, and a chat can be several notes read
   * as one under another key: that is the one on screen, so its threads are read too.
   */
  private async chatRead(thread: string, chat: string): Promise<string> {
    const read = this.state.mail[thread]?.thread?.chat ?? chat;
    if (read !== chat) await this.readThreads(read);
    return read;
  }
  /** One that waited has gone: read back its thread, then the lists it changed. */
  async landed({ thread, chat }: { thread: string; chat: string }): Promise<void> {
    await this.readThread(thread, true);
    void Promise.all([this.readThreads(this.state.mail[thread]?.thread?.chat ?? chat), this.readChats("inbox", { live: true }), this.readAsks()]);
  }
  async start(chat: string, topic: string, text: string): Promise<Sent> {
    return this.after(await this.api.start({ chat, topic: topic.trim(), text: text.trim() }).catch((): Sent => ({ ok: false, problem: NOT_SENT })));
  }
  async reply(thread: string, text: string): Promise<Sent> {
    return this.after(await this.api.reply({ thread, text: text.trim() }).catch((): Sent => ({ ok: false, problem: NOT_SENT })));
  }
  async close(thread: string): Promise<string | null> {
    const problem = await this.api.close(thread).catch(() => NOT_CLOSED);
    if (problem !== null) return problem;
    const chat = this.state.mail[thread]?.thread?.chat;
    await Promise.all([this.readThread(thread, true), ...(chat === undefined ? [] : [this.readThreads(chat)]), this.readChats("inbox", { live: true }), this.readAsks()]);
    return null;
  }

  /** Rows out of the list, with its counts: answers the ones it took. */
  private take(gone: ReadonlySet<string>): Record<Section, AskRow[]> {
    const { sections, counts } = this.state.asks;
    const taken = each((of) => sections?.[of].filter((row) => gone.has(row.ask)) ?? []);
    if (sections !== null) this.set({ asks: { ...this.state.asks, sections: each((of) => sections[of].filter((row) => !gone.has(row.ask))), counts: counts && { ...counts, ...each((of) => Math.max(0, counts[of] - taken[of].length)) } } });
    return taken;
  }
  /** Rows that did not close, back where they were: the list is drawn in its own order. */
  private putBack(taken: Record<Section, AskRow[]>, stayed: ReadonlySet<string>): void {
    const { sections, counts } = this.state.asks;
    if (sections === null) return;
    const back = each((of) => taken[of].filter((row) => stayed.has(row.ask) && !sections[of].some((had) => had.ask === row.ask)));
    this.set({ asks: { ...this.state.asks, sections: each((of) => [...sections[of], ...back[of]]), counts: counts && { ...counts, ...each((of) => counts[of] + back[of].length) } } });
  }
  /** The asks that are settled leave the list at once; then what they changed is read again. `had`: rows taken out before. */
  private settled(done: AsksDone, had: AskRow[] = []): AsksDone {
    if (!done.ok) return done;
    const gone = new Set(done.results.filter((one) => one.outcome !== "refused").map((one) => one.ask));
    if (gone.size === 0) return done;
    const taken = this.take(gone);
    for (const { thread } of [...had.filter((row) => gone.has(row.ask)), ...SECTIONS.flatMap((of) => taken[of])]) {
      if (thread === null || this.state.mail[thread] === undefined) continue;
      if (thread === this.watching) void this.readThread(thread, true);
      else this.forget(thread);
    }
    void this.readAsks();
    void this.readChats("inbox", { live: true });
    return done;
  }
  /** Closed for one reason. `ahead`: the rows go as it is asked for, and one that would not close comes back. */
  async closeAsks(asks: readonly string[], reason: string, { ahead = false } = {}): Promise<AsksDone> {
    const taken = this.take(new Set(ahead ? asks : []));
    for (const ask of ahead ? asks : []) this.leaving.add(ask);
    const results: AskResult[] = [];
    for (let from = 0; from < asks.length; from += AT_ONCE) {
      const some = asks.slice(from, from + AT_ONCE);
      const done = await this.api.closeAsks(some, reason).catch((): AsksDone => ({ ok: false, problem: NOT_CLOSED }));
      // What was closed before a call that failed stays closed, so the rest are told apart from it.
      const said = new Map(done.ok ? done.results.map((one) => [one.ask, one]) : []);
      results.push(...some.map((ask): AskResult => said.get(ask) ?? { ask, outcome: "refused", ref: null, told: false, problem: done.ok ? NOT_CLOSED : done.problem }));
    }
    for (const ask of asks) this.leaving.delete(ask);
    this.putBack(taken, new Set(results.filter((one) => one.outcome === "refused").map((one) => one.ask)));
    return this.settled({ ok: true, results }, SECTIONS.flatMap((of) => taken[of]));
  }
  async answerAsk(ask: string, text: string): Promise<AsksDone> {
    return this.settled(await this.api.answerAsk(ask, text).catch((): AsksDone => ({ ok: false, problem: NOT_SENT })));
  }
}

export const NOT_CLOSED = "That didn’t close. Try again in a moment.";
export const NOT_SENT = "That didn’t send. Your words are still here.";
