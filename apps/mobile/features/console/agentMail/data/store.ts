/**
 * What Agent Mail holds while it is open: each read's rows, 50 at a time, and how a live frame changes them. No React,
 * so its rules are tested without a screen. `useMailStore` draws from it.
 *
 * A frame only names a thread. The words come from a read, where the server checks who is asking.
 */

import { leave, MAY_HAVE_HANDED, NOT_CLOSED, NOT_REOPENED, quieted, without, type Leaving } from "./closing";
import { moveLater, turnIn, NOT_BACK, NOT_LATER } from "./later";
import { each, joined, NONE, only, putBack, rowsOf, staying, take, type Section, type Taken } from "./askList";
import { inTurn, notTheirs, refusedOf } from "./inTurn";
import type { AskResult, AskRow, AsksDone, ChatRow, MailApi, MailFrame, MailLive, MailPlace, MailView, Handed, MessageRow, PeopleMap, SavedPort, Sent, ThreadRow, ThreadsPage, GroupChange } from "./types";
import { AHEAD_THREADS, everyone, nextReads, ReadAhead, resting } from "./ahead";
import { askKey, byTime, chatKey, messageKey, nothing, startOf, threadKey, type ChatThreads, type HeldThread, type Listed, type MailState } from "./held";
import { learnBot } from "./botState";
import { sameSides } from "./names";
import { PacedReads } from "./pacedReads";
import { NOT_MOVED, NOT_PINNED, NOT_UNPINNED, pinsWith } from "./pins";
import { join, keepOrder, MAY_HAVE_SENT, NOT_SENT, orderChats } from "./words";
import { markedAs, NOT_UNREAD, oneLess, oneMore } from "./unread";

export type { ChatThreads, HeldAsks, HeldThread, Listed, MailState } from "./held";

/** How often the page asks when nothing pushes to it. */
export const POLL_MS = 2 * 60_000;
/** Notes whose chat is remembered. */
const PLACES = 50;

/** Lists held from earlier in the session are drawn as they are, and say so only when the current ones take this long. */
export const SLOW_MS = 1_000;

export class MailStore {
  private state: MailState;
  private readonly listeners = new Set<() => void>();
  private stopLive: (() => void) | null = null;
  private escalation: ReturnType<typeof setTimeout> | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;
  /** The thread on screen, whose new messages land at its end. */
  private watching: string | null = null;
  /** The chat opened last: asked for again with the rest, since what it opened on may have been asked for early. */
  private onChat: string | null = null;
  /** Asks taken out of the list while their close is on its way. */
  private readonly leaving = new Set<string>();
  /** Topics being marked done, gone from the open ones already whatever a read says, each with the chat it leaves waiting on nobody. */
  private readonly shutting = new Map<string, string | null>();
  /** What the ones marked done took with them, for an undo. */
  private readonly shut = new Map<string, Leaving & { chat: string | undefined }>();
  /** What the last close took out, and what an undo has put back while it is on its way. */
  private undoable: Taken = NONE;
  private returning: Taken = NONE;
  /** Asks being put off or brought back, until a read has shown it. */
  private readonly putting = new Map<string, number | null>();
  /** The pins as the last read had them, and those pressed that no read has shown yet (`pins.ts`). */
  private saidPins: readonly ChatRow[] = [];
  private readonly pressed = new Map<string, ChatRow | null>();
  /** One pin is told at a time, so the last press is the one the server ends on. */
  private telling: Promise<unknown> = Promise.resolve();
  private view: MailView = "inbox";
  /** Someone's pointer or scroll is on the list, so its rows keep their places. */
  private held = false;
  /** Something arrived while it was held, so the order is behind. */
  private behind = false;
  /** Each read's latest ask: an older answer landing late is dropped. */
  private readonly turn = new Map<string, number>();
  /** The reads live frames ask for. */
  private readonly paced = new PacedReads(() => this.isAway, () => void (this.missedAway = true));
  /** First pages on their way for an opening, asked ahead or by the press itself: the second takes the first's answer. */
  private readonly opening = new Map<string, Promise<void>>();
  private readonly ahead = new ReadAhead();
  private isAway = false;
  /** Something came while the page was away, so what it shows is behind. */
  private missedAway = false;

  constructor(
    private readonly api: MailApi,
    private readonly live: MailLive | null,
    private readonly saved: SavedPort | null,
    private readonly me: string,
  ) {
    const held = saved?.held() ?? null;
    if (held !== null) {
      this.state = resting(held);
      this.saidPins = this.state.pins;
      return;
    }
    this.state = startOf(saved?.read() ?? null);
    this.saidPins = this.state.pins;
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
    const held = this.state.people;
    // Nobody new or changed: the same map, so no row is drawn again for it.
    if (people === undefined || Object.entries(people).every(([id, each]) => held[id] !== undefined && sameSides([held[id]], [each]))) return held;
    return { ...held, ...people };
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
    let going = true;
    const slow = setTimeout(() => this.set({ updating: this.state.chats.inbox.rows !== null }), SLOW_MS);
    // What a row opens on is asked for as its own list lands: a press can come right behind it.
    const then = (ahead: () => void) => () => void (going && ahead());
    const inbox = this.readChats("inbox", { opened }).then(then(() => this.chatsAhead()));
    const asks = this.readAsks().then(then(() => this.asksAhead()));
    void Promise.all([inbox, asks]).then(() => {
      clearTimeout(slow);
      if (!going) return;
      this.set({ updating: false });
      this.restAhead();
    });
    this.stopLive = this.live?.((frame) => this.hear(frame)) ?? null;
    if (this.live === null) this.pollInstead();
    return () => {
      going = false;
      clearTimeout(slow);
      this.ahead.stop();
      this.opening.clear();
      this.saved?.hold(this.state);
      this.stopLive?.();
      this.stopLive = null;
      this.stopPoll();
      if (this.escalation !== null) clearTimeout(this.escalation);
      this.paced.close();
      // Reads still on their way land nowhere.
      for (const [name, turn] of this.turn) this.turn.set(name, turn + 1);
    };
  }

  /** A chat is open on the note at `path`: kept, so its address opens at once the next time. */
  place(path: string, at: MailPlace): void {
    const was = this.state.places[path];
    const note_id = at.note_id ?? was?.note_id ?? null;
    if (was !== undefined && was.chat === at.chat && was.note_id === note_id) return;
    const { [path]: _, ...rest } = this.state.places;
    this.set({ places: Object.fromEntries([[path, { ...at, note_id }], ...Object.entries(rest)].slice(0, PLACES)) });
    this.keep();
  }

  private keep(): void {
    const { chats, pins, asks, people, places } = this.state;
    if (chats.inbox.failed || chats.inbox.loading || asks.failed || asks.loading) return;
    this.saved?.keep({
      chats: { inbox: chats.inbox.rows ?? undefined, team: chats.team.rows ?? undefined },
      pins: [...pins],
      asks: asks.sections === null || asks.counts === null ? undefined : { ...asks.sections, counts: asks.counts },
      people,
      places,
    });
  }

  /** What is likely to be pressed next, read while nobody waits: what the top rows open on, then the rest. */
  private chatsAhead(): void {
    const chats = nextReads(this.state).chats.filter((chat) => this.state.threads[chat]?.open.rows == null);
    // Not in line behind the asks' threads, whose list can land first: a chat pressed before this is asked costs one more.
    if (chats.length > 0) void this.openSeveral(chats).catch(() => {});
  }
  private asksAhead(): void {
    for (const thread of nextReads(this.state).threads) this.expect({ thread }, false);
  }
  private restAhead(): void {
    if (this.state.chats.team.rows === null) this.ahead.ask("team", () => this.readChats("team"));
    if (everyone.held(this.api) === null) this.ahead.ask("names", () => this.api.search("").then((page) => everyone.keep(this.api, page)));
  }
  /** The row for this is about to be pressed, so what it opens on is on its way first. */
  expect({ chat, thread }: { chat?: string; thread?: string }, soon = true): void {
    if (thread !== undefined && this.state.mail[thread]?.rows == null) this.ahead.ask(`thread:${thread}`, () => this.openThread(thread), soon);
    if (chat === undefined) return;
    if (this.state.threads[chat]?.open.rows == null) this.ahead.ask(`threads:${chat}`, () => this.threadsOnce(chat).then(() => this.expectLone(chat, soon)), soon);
    else this.expectLone(chat, soon);
  }
  /** A chat of one open thread opens on that thread (`MailApp`). */
  private expectLone(chat: string, soon: boolean): void {
    const held = this.state.threads[chat];
    if (held?.open.rows?.length === 1 && held.closedCount === 0) this.expect({ thread: held.open.rows[0]!.thread }, soon);
  }
  private once(name: string, read: () => Promise<void>): Promise<void> {
    const going = this.opening.get(name);
    if (going !== undefined) return going;
    const mine = read().finally(() => {
      if (this.opening.get(name) === mine) this.opening.delete(name);
    });
    this.opening.set(name, mine);
    return mine;
  }
  /** A chat's threads for opening it: what is held shows, and this is what replaces it. */
  openThreads(chat: string): Promise<void> {
    this.onChat = chat;
    return this.threadsOnce(chat);
  }
  private threadsOnce(chat: string): Promise<void> {
    return this.once(`threads:${chat}`, () => this.readThreads(chat));
  }
  /** The same for several chats in one read. A press on one of them meanwhile waits for this answer. */
  private async openSeveral(chats: readonly string[]): Promise<void> {
    const all = this.api.several(chats);
    const page = (chat: string) => all.then((pages) => pages[chat] ?? this.api.threads(chat));
    await Promise.all(chats.map((chat) => this.once(`threads:${chat}`, () => this.readThreads(chat, { page: () => page(chat) }))));
    for (const chat of chats.slice(0, AHEAD_THREADS)) this.expectLone(chat, false);
  }
  private openThread(thread: string): Promise<void> {
    return this.once(`thread:${thread}`, () => this.readThread(thread, false));
  }

  private stopPoll(): void {
    if (this.poll !== null) clearInterval(this.poll);
    this.poll = null;
  }
  private pollInstead(): void {
    if (this.poll === null) this.poll = setInterval(() => this.refresh(), POLL_MS);
  }

  /** Nobody can see the page (a tab behind another): what arrives is read once, when it is in front again. */
  away(is: boolean): void {
    this.isAway = is;
    if (is || !this.missedAway) return;
    this.missedAway = false;
    this.refresh();
  }

  /** Everything on screen, asked for again: after a dropped connection, or on a poll. */
  refresh(): void {
    if (this.isAway) {
      this.missedAway = true;
      return;
    }
    void this.readChats("inbox", { live: true });
    if (this.view === "team") void this.readChats("team", { live: true });
    void this.readAsks();
    const watched = this.watching === null ? undefined : this.state.mail[this.watching]?.thread?.chat;
    for (const chat of new Set([this.onChat, watched])) if (chat != null) void this.readThreads(chat);
    if (this.watching !== null) void this.readThread(this.watching, true);
  }

  hear(frame: MailFrame): void {
    // Kept even while nobody is looking: it says all there is to know, so nothing is read for it.
    if (frame.t === "bot") return learnBot(frame.ids, frame.bot);
    if (frame.t === "asks") {
      this.set({ asks: { ...this.state.asks, counts: frame.counts } });
      if (this.isAway) this.missedAway = true;
      else void this.paced.read("asks", () => this.readAsks());
    } else if (frame.t === "back") {
      this.stopPoll();
      this.refresh();
    }
    else if (frame.t === "not_served") this.pollInstead();
    else if (this.isAway) this.missedAway = true;
    else if (frame.t === "pins") void this.paced.read("inbox", () => this.readChats("inbox", { live: true }));
    else if (frame.what === "read") {
      // Only what is drawn under a message moved: no list says when a bot read one.
      const { thread } = frame;
      if (this.state.mail[thread] !== undefined) void this.paced.read(`thread:${thread}`, () => this.readThread(thread, thread === this.watching));
    } else {
      const { chat, thread } = frame;
      void this.paced.read("inbox", () => this.readChats("inbox", { live: true }));
      // Team off screen is read again when it is turned to.
      if (this.view === "team") void this.paced.read("team", () => this.readChats("team", { live: true }));
      if (this.state.threads[chat] !== undefined) void this.paced.read(`threads:${chat}`, () => this.readThreads(chat));
      if (thread === this.watching) void this.paced.read(`thread:${thread}`, () => this.readThread(thread, true), frame.what !== "seen");
      // One read earlier takes what is new now, so opening it again has nothing to wait for.
      else if (frame.what !== "seen" && this.state.mail[thread] !== undefined) void this.paced.read(`thread:${thread}`, () => this.readThread(thread, false));
    }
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

  /** The list on screen: what is held of it shows, and is read again behind. */
  show(view: MailView): void {
    if (this.view === view) return;
    this.view = view;
    void this.readChats(view);
  }

  async readChats(view: MailView, { live = false, opened }: { live?: boolean; opened?: string } = {}): Promise<void> {
    const current = this.asking(`chats:${view}`);
    this.setChats(view, { loading: true, failed: false });
    try {
      const page = await this.api.chats(view);
      if (!current()) return;
      // Someone's first opening ever: what came before it is read, so only mail from now on shows as new.
      if (page.first === true && opened !== undefined) void this.api.seen("all", this.api.askedAt?.() ?? opened).catch(() => {});
      const had = this.state.chats[view].rows;
      const fresh = orderChats(quieted(page.chats, this.shutting));
      // Rows past the first page were read by scrolling; the first page alone must not take them away.
      const deeper = had !== null && had.length > page.chats.length && page.next !== null;
      // Each of their people with no mail yet comes with the first page, so one that isn't there now has mail.
      const all = deeper ? join(fresh, had.filter((each) => each.last_at !== ""), chatKey) : fresh;
      const rows = had === null || (live && !this.held) ? (live && deeper ? orderChats(all) : all) : keepOrder(had, all, chatKey);
      if (live && this.held) this.behind = true;
      this.set({ people: this.meet(page.people), ...(view === "inbox" ? { answered: true } : {}) });
      if (page.pinned !== undefined) this.setPins(quieted(page.pinned, this.shutting));
      this.setChats(view, { rows, next: deeper ? this.state.chats[view].next : page.next, loading: false });
      this.keep();
    } catch {
      if (current()) this.setChats(view, { loading: false, failed: true });
    }
  }

  private setPins(said: readonly ChatRow[]): void {
    this.saidPins = said;
    this.set({ pins: pinsWith(said, this.pressed) });
  }
  /** Pinned, put in a section, or taken out of either, as it is pressed; put back, with why, where the server would not. */
  async pin(row: ChatRow, on: boolean, section?: string): Promise<string | null> {
    const press = on ? { ...row, filed: section } : null;
    this.pressed.set(row.chat, press);
    this.setPins(this.saidPins);
    const told = this.telling.then(() => this.api.pin(row.chat, on, section)).catch(() => (section !== undefined ? NOT_MOVED : on ? NOT_PINNED : NOT_UNPINNED));
    this.telling = told;
    const problem = await told;
    // Pressed again since: that press says how it ends.
    if (!this.pressed.has(row.chat) || this.pressed.get(row.chat) !== press) return problem;
    if (problem === null) await this.readChats("inbox", { live: true });
    if (this.pressed.get(row.chat) !== press) return problem;
    // Kept as pressed where that read did not land.
    const said = problem === null ? pinsWith(this.saidPins, new Map([[row.chat, press]])) : this.saidPins;
    this.pressed.delete(row.chat);
    this.setPins(said);
    return problem;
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

  // A reporting deadline can pass without a single live event.
  private checkEscalation(ms?: number): void {
    if (this.escalation !== null) clearTimeout(this.escalation);
    this.escalation = ms === undefined ? null : setTimeout(() => {
      if (this.isAway) this.missedAway = true;
      else void this.readAsks();
    }, Math.max(1000, Math.min(ms, 86400000)));
  }

  async readAsks(more = false): Promise<void> {
    const had = this.state.asks;
    if (more && (had.loading || had.next === null)) return;
    const current = this.asking("asks");
    this.set({ asks: { ...this.state.asks, loading: true, failed: false } });
    try {
      let page = await this.api.asks(more ? had.next : null);
      const due = page.escalationIn;
      // Read again as far as it was read before, so rows somebody scrolled to or picked don't leave under them.
      const far = more || had.sections === null ? 0 : rowsOf(had.sections).length;
      while (page.next !== null && rowsOf(page).length < far && current()) page = joined(page, await this.api.asks(page.next));
      if (!current()) return;
      if (!more) this.checkEscalation(due);
      const old = this.state.asks.sections;
      const stay = staying(page, this.leaving);
      const put = (of: Section) => (more && old !== null ? join(old[of], stay[of], askKey) : stay[of]);
      this.set({
        people: this.meet(page.people),
        asks: [...this.putting].reduce((asks, [ask, until]) => moveLater(asks, ask, until), putBack({ ...this.state.asks, sections: each(put), counts: stay.counts, next: page.next, loading: false }, this.returning)),
      });
      this.keep();
    } catch {
      if (current()) {
        if (!more) this.checkEscalation(POLL_MS);
        this.set({ asks: { ...this.state.asks, loading: false, failed: true } });
      }
    }
  }

  private setThreads(chat: string, change: (had: ChatThreads) => ChatThreads): void {
    const had = this.state.threads[chat] ?? { open: nothing<ThreadRow>(), closed: nothing<ThreadRow>(), closedCount: 0 };
    this.set({ threads: { ...this.state.threads, [chat]: change(had) } });
  }

  async readThreads(chat: string, { more = false, page: read }: { more?: boolean; page?: () => Promise<ThreadsPage> } = {}): Promise<void> {
    const list = this.state.threads[chat]?.open;
    if (more && (list === undefined || list.loading || list.next === null)) return;
    const current = this.asking(`threads:${chat}`);
    this.setThreads(chat, (had) => ({ ...had, open: { ...had.open, loading: true, failed: false } }));
    try {
      const page = without(await (read?.() ?? this.api.threads(chat, { next: more ? list!.next : null })), this.shutting);
      if (!current()) return;
      this.set({ people: this.meet(page.people) });
      this.setThreads(chat, (had) => ({
        ...had,
        closedCount: page.closed_count,
        open: { ...had.open, rows: more ? join(had.open.rows ?? [], page.threads, threadKey) : page.threads, next: page.next, loading: false },
      }));
      // The closed ones on screen changed with them: one just closed, or a reply opened one again.
      if (!more && this.state.threads[chat]?.closed.rows != null) void this.readClosed(chat);
    } catch (error) {
      if (current()) this.setThreads(chat, (had) => ({ ...(notTheirs(error) ? { closed: nothing<ThreadRow>(), closedCount: 0 } : had), open: { ...(notTheirs(error) ? nothing<ThreadRow>() : had.open), loading: false, failed: true } }));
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
    // What is held is on screen now, so it is read now; what the read adds is read when it lands.
    this.saw(thread);
    void this.openThread(thread).then(() => {
      if (this.watching === thread) this.saw(thread);
    });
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
    } catch (error) {
      // Gone, or not this reader's any more: what was held of it goes too.
      if (current()) this.setMail(thread, (had) => (notTheirs(error) ? { ...nothing<MessageRow>(), thread: null, fresh: null, failed: true } : { ...had, loading: false, failed: true }));
    }
  }
  retryThread(thread: string): void {
    void this.readThread(thread, false).then(() => this.watching === thread && this.saw(thread));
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
    this.draw(chat, thread, false);
    // A closed thread was never counted.
    if (held.thread.state === "closed") return;
    // Without a count, a chat is read once every open thread in it is.
    const open = this.state.threads[chat]?.open;
    const allRead = open !== undefined && open.next === null && !(open.rows ?? []).some((each) => each.unread);
    this.recount(chat, (each) => oneLess(each, allRead));
  }

  /** Marks an open topic of `chat` unread until the reader opens it again. It shows at once; answers why it was not kept, or null. */
  async unread(chat: string, thread: string): Promise<string | null> {
    if (this.state.threads[chat]?.open.rows?.some((each) => each.thread === thread && !each.unread) !== true) return null;
    this.draw(chat, thread, true);
    this.recount(chat, oneMore);
    const problem = await this.api.unread(thread).catch(() => NOT_UNREAD);
    if (problem !== null) void Promise.all([this.readThreads(chat), this.readChats("inbox", { live: true })]);
    return problem;
  }

  /** One topic read or unread, wherever it is held. */
  private draw(chat: string, thread: string, unread: boolean): void {
    const as = markedAs(thread, unread);
    if (this.state.mail[thread] !== undefined) this.setMail(thread, (had) => ({ ...had, thread: had.thread === null ? null : as(had.thread) }));
    if (this.state.threads[chat] === undefined) return;
    this.setThreads(chat, (had) => ({ ...had, open: { ...had.open, rows: had.open.rows?.map(as) ?? null }, closed: { ...had.closed, rows: had.closed.rows?.map(as) ?? null } }));
  }

  /** A chat's row counted again, in both lists and the pins. */
  private recount(chat: string, count: (row: ChatRow) => ChatRow): void {
    const counted = (each: ChatRow) => (each.chat === chat ? count(each) : each);
    for (const view of ["inbox", "team"] as const) {
      const list = this.state.chats[view].rows;
      if (list !== null) this.setChats(view, { rows: list.map(counted) });
    }
    if (this.saidPins.some((each) => each.chat === chat)) this.setPins(this.saidPins.map(counted));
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
  async start(chat: string, topic: string, text: string, asks?: readonly string[]): Promise<Sent> {
    return this.after(await this.api.start({ chat, topic: topic.trim(), text: text.trim(), asks }).catch((): Sent => ({ ok: false, problem: MAY_HAVE_SENT })));
  }
  async reply(thread: string, text: string, { to, update, cant }: { to?: string; update?: true; cant?: true } = {}): Promise<Sent> {
    return this.after(await this.api.reply({ thread, text: text.trim(), to, update, cant }).catch((): Sent => ({ ok: false, problem: MAY_HAVE_SENT })));
  }
  /** Marked done: it leaves the lists as it is asked for, and comes back where the server would not. Answers why not, or null. */
  async close(thread: string, chat = this.state.mail[thread]?.thread?.chat): Promise<string | null> {
    const left = leave(this.state, thread, chat, this.me);
    this.shutting.set(thread, left.quiet ? chat! : null);
    for (const ask of left.asks) this.leaving.add(ask);
    this.set(left.now);
    const problem = await this.api.close(thread).catch(() => NOT_CLOSED);
    this.shutting.delete(thread);
    for (const ask of left.asks) this.leaving.delete(ask);
    if (problem !== null) this.set(left.back(this.state));
    else this.shut.set(thread, { ...left, chat });
    this.moved(thread, chat);
    return problem;
  }
  /** Handed to whoever `to` is a chat with. Nothing moves until it is answered: the page shows what the server says of it. */
  async hand(thread: string, to: string, name: string): Promise<Handed> {
    const from = this.state.mail[thread]?.thread?.chat;
    const said = await this.api.hand({ thread, chat: to, name }).catch((): Handed => ({ ok: false, problem: MAY_HAVE_HANDED }));
    if (!said.ok) return said;
    this.set({ people: this.meet(said.people) });
    this.moved(thread, from);
    if (said.chat !== null && this.state.threads[said.chat] !== undefined) void this.readThreads(said.chat);
    return said;
  }
  private readonly moved = (thread: string, chat: string | undefined) =>
    void Promise.all([...(chat === undefined ? [] : [this.readThreads(chat)]), this.readChats("inbox", { live: true }), this.readAsks(), this.readThread(thread, this.watching === thread)]);
  /** Whether this one can be opened again as it was. With no ask in it there is nothing to ask again: a reply opens it. */
  readonly mayReopen = (thread: string) => (this.shut.get(thread)?.asks.length ?? 0) > 0;
  /** One just marked done, open again as it was, at once; answers why not, or null. A read still on its way is dropped: it would take it out again. */
  async reopen(thread: string): Promise<string | null> {
    const left = this.shut.get(thread)!;
    for (const read of ["asks", "chats:inbox", `threads:${left.chat}`]) this.asking(read);
    this.set(left.back(this.state));
    const said = await this.api.reopenAsks(left.asks).catch((): AsksDone => ({ ok: false, problem: NOT_REOPENED }));
    this.moved(thread, left.chat);
    return said.ok ? (said.results.find((each) => each.outcome === "refused")?.problem ?? null) : said.problem;
  }

  /** A group renamed, or its members changed; then the lists it moved in are read again. */
  async group(chat: string, change: GroupChange): Promise<string | null> {
    const problem = await this.api.group(chat, change).catch(() => NOT_CHANGED);
    if (problem === null) await Promise.all([this.readChats("inbox", { live: true }), ...(this.state.chats.team.rows === null ? [] : [this.readChats("team", { live: true })])]);
    return problem;
  }

  /** The asks that are settled leave the list at once; then what they changed is read again. `had`: rows taken out before. */
  private settled(done: AsksDone, had: Taken = NONE): AsksDone {
    if (!done.ok) return done;
    const gone = new Set(done.results.filter((one) => one.outcome !== "refused").map((one) => one.ask));
    if (gone.size === 0) return done;
    const { asks, taken } = take(this.state.asks, gone);
    this.set({ asks });
    this.undoable = each((of) => [...only(had, gone)[of], ...taken[of]]);
    this.changed(rowsOf(this.undoable));
    return done;
  }
  /** What a close or an undo touched is read again: the list, the chats, and any of its threads that was read. */
  private changed(rows: readonly AskRow[]): void {
    for (const { thread } of rows) {
      if (thread === null || this.state.mail[thread] === undefined) continue;
      void this.paced.read(`thread:${thread}`, () => this.readThread(thread, thread === this.watching), true);
    }
    void this.readAsks();
    void this.readChats("inbox", { live: true });
  }
  /** Closed for one reason. The rows go as it is asked for, and one that would not close comes back. */
  closeAsks(asks: readonly string[], reason: string, cant = false): Promise<AsksDone> {
    return this.goingFirst(asks, (some) => this.api.closeAsks(some, reason, cant), NOT_CLOSED);
  }
  private async goingFirst(asks: readonly string[], act: (some: string[]) => Promise<AsksDone>, otherwise: string): Promise<AsksDone> {
    const { asks: left, taken } = take(this.state.asks, new Set(asks));
    this.set({ asks: left });
    for (const ask of asks) this.leaving.add(ask);
    const results = await inTurn(asks, act, otherwise);
    for (const ask of asks) this.leaving.delete(ask);
    this.set({ asks: putBack(this.state.asks, only(taken, refusedOf(results))) });
    return this.settled({ ok: true, results }, taken);
  }
  /** The last close undone, for `closed`, what it answered: the rows are back as it is asked for, and one that would not open goes again. */
  async undoClose(closed: readonly AskResult[]): Promise<AskResult[]> {
    const back = only(this.undoable, new Set(closed.map((one) => one.ask)));
    this.undoable = NONE;
    this.returning = back;
    this.set({ asks: putBack(this.state.asks, back) });
    const askOf = new Map(closed.map((one) => [one.ref ?? one.ask, one.ask]));
    const results = (await inTurn([...askOf.keys()], (some) => this.api.reopenAsks(some), NOT_REOPENED)).map((one) => ({ ...one, ask: askOf.get(one.ask)! }));
    this.returning = NONE;
    this.set({ asks: take(this.state.asks, refusedOf(results)).asks });
    this.changed(rowsOf(back));
    return results;
  }
  /** One of the reader's own put off until then, or with null brought back: moved as it is pressed, and put back, with why, where the server would not. */
  async putOff(ask: string, until: number | null): Promise<string | null> {
    const was = this.state.asks.sections?.later.find((row) => row.ask === ask)?.back_at ?? null;
    this.putting.set(ask, until);
    this.set({ asks: moveLater(this.state.asks, ask, until) });
    this.turnOf(ask);
    const problem = await this.api.later([ask], until).catch(() => (until === null ? NOT_BACK : NOT_LATER));
    // Pressed again since: that press says how it ends.
    if (this.putting.get(ask) !== until) return problem;
    if (problem === null) await this.backAgain();
    if (this.putting.get(ask) !== until) return problem;
    this.putting.delete(ask);
    if (problem !== null) this.set({ asks: moveLater(this.state.asks, ask, was === null ? null : Date.parse(was)) });
    this.turnOf(ask);
    return problem;
  }
  /** The time of one put off has come: the list and its chat's row are read again. */
  readonly backAgain = () => Promise.all([this.readAsks(), this.readChats("inbox", { live: true })]);
  /** The chat of this ask says it is the reader's turn while any of its asks is. */
  private turnOf(ask: string): void {
    const turn = turnIn(this.state.asks, ask);
    if (turn !== null) this.recount(turn.chat, (row) => ({ ...row, waiting_on_you: turn.mine }));
  }
  /** Answered where it sits. The row goes as it is sent, and comes back if it did not. */
  answerAsk(ask: string, text: string): Promise<AsksDone> {
    return this.goingFirst([ask], () => this.api.answerAsk(ask, text).catch((): AsksDone => ({ ok: false, problem: MAY_HAVE_SENT })), NOT_SENT);
  }
}

export const NOT_CHANGED = "That didn’t change. Try again in a moment.";
export { NOT_CLOSED, NOT_REOPENED, NOT_SENT };
