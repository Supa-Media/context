/** Topics put aside from their rows, and asks put off from Needs you: drawn as they are pressed, told to the server, and put back where it would not. */

import { asideOf, asksAside, moveAside, NOT_ASIDE, setAside, type Aside } from "./aside";
import type { ChatThreads, HeldAsks, MailState } from "./held";
import { moveLater, NOT_BACK, NOT_LATER, turnIn } from "./later";
import type { ChatRow, MailApi, ThreadRow } from "./types";

/** The most one call takes. */
const AT_ONCE = 50;

interface Page {
  api(): Pick<MailApi, "aside" | "later">;
  get(): MailState;
  set(change: Partial<MailState>): void;
  /** Reads the asks and the chats again, and this chat's topics where they are held. */
  read(chat: string | null): Promise<unknown>;
  /** Changes this chat's row wherever it is listed. */
  recount(chat: string, count: (row: ChatRow) => ChatRow): void;
}

export class Asides {
  /** Those on their way, held to over any read that lands meanwhile. */
  private readonly going = new Map<string, { chat: string; to: Aside }>();
  /** Asks being put off or brought back, until a read has shown it. */
  private readonly putting = new Map<string, number | null>();
  /** Archived from this page, as they were. */
  private readonly kept = new Map<string, ThreadRow>();
  /** One is told at a time, so an undo never lands before what it undoes. */
  private telling: Promise<unknown> = Promise.resolve();
  constructor(private readonly page: Page) {}

  over = (chat: string, lists: ChatThreads): ChatThreads => [...this.going].reduce((now, [thread, each]) => (each.chat === chat ? moveAside(now, thread, each.to, this.kept.get(thread)) : now), lists);
  overAsks = (asks: HeldAsks): HeldAsks => [...this.going].reduce((now, [thread, each]) => asksAside(now, thread, each.to), [...this.putting].reduce((now, [ask, until]) => moveLater(now, ask, until), asks));

  private tell(call: () => Promise<string | null>, otherwise: string): Promise<string | null> {
    const told = this.telling.then(call).catch(() => otherwise);
    this.telling = told;
    return told;
  }

  /** When the last message shown of a topic was sent, in milliseconds. What lands after it is not put aside with it. */
  private shownAt(chat: string, thread: string): number | null {
    const { threads, mail } = this.page.get();
    const rows = [...(threads[chat]?.open.rows ?? []), ...(threads[chat]?.closed.rows ?? []), this.kept.get(thread), mail[thread]?.thread];
    const times = rows.flatMap((row) => (row?.thread === thread ? [Date.parse(row.last_at)] : [])).filter(Number.isSafeInteger);
    return times.length === 0 ? null : Math.max(...times);
  }

  /** How a topic is put aside now, wherever it is held. */
  of(chat: string, thread: string): Aside {
    const { threads, mail, asks } = this.page.get();
    const row = [...(threads[chat]?.open.rows ?? []), ...(threads[chat]?.closed.rows ?? [])].find((each) => each.thread === thread) ?? mail[thread]?.thread;
    const back = asks.sections?.later.find((each) => each.thread === thread)?.back_at;
    return asideOf(row) ?? (back == null ? null : Date.parse(back));
  }

  private draw(chat: string, thread: string, to: Aside): void {
    const { threads, mail, asks } = this.page.get();
    const held = mail[thread];
    const row = threads[chat]?.open.rows?.find((each) => each.thread === thread);
    if (to === "reply" && row !== undefined) this.kept.set(thread, row);
    this.page.set({
      ...(threads[chat] === undefined ? {} : { threads: { ...threads, [chat]: moveAside(threads[chat]!, thread, to, this.kept.get(thread)) } }),
      ...(held === undefined || held.thread === null ? {} : { mail: { ...mail, [thread]: { ...held, thread: setAside(held.thread, to) } } }),
      asks: asksAside(asks, thread, to),
    });
    const ask = asks.sections === null ? undefined : [...asks.sections.you, ...asks.sections.later].find((each) => each.thread === thread)?.ask;
    if (ask !== undefined) this.turnOf(ask);
  }

  /** Each of these topics of `chat` put as `to` says. Answers why they were not, or null. */
  async put(chat: string, which: ReadonlyMap<string, Aside>): Promise<string | null> {
    const was = new Map([...which.keys()].map((thread) => [thread, this.of(chat, thread)] as const));
    const shown = new Map([...which.keys()].map((thread) => [thread, this.shownAt(chat, thread)] as const));
    const mine = new Map([...which].map(([thread, to]) => [thread, { chat, to }] as const));
    for (const [thread, each] of mine) {
      this.going.set(thread, each);
      this.draw(chat, thread, each.to);
    }
    let problem: string | null = null;
    for (const to of new Set(which.values())) {
      const all = [...which].filter((each) => each[1] === to).map(([thread]) => thread);
      for (let from = 0; from < all.length; from += AT_ONCE) {
        const some = all.slice(from, from + AT_ONCE);
        const at = some.map((thread) => shown.get(thread) ?? null);
        const known = to === null || at.includes(null) ? undefined : (at as number[]);
        const said = await this.tell(() => this.page.api().aside(some, to, known), NOT_ASIDE);
        problem ??= said;
        // Pressed again since: that press says how it ends.
        for (const thread of said === null ? [] : some) {
          if (this.going.get(thread) !== mine.get(thread)) continue;
          this.going.delete(thread);
          this.draw(chat, thread, was.get(thread)!);
        }
      }
    }
    // What the read says stands: a message that landed meanwhile keeps its topic where it was.
    for (const [thread, each] of mine) if (this.going.get(thread) === each) this.going.delete(thread);
    await this.page.read(chat);
    return problem;
  }

  /** One of the reader's own put off until then, or with null brought back: moved as it is pressed, and put back, with why, where the server would not. */
  async putOff(ask: string, until: number | null): Promise<string | null> {
    const move = (to: number | null) => (this.page.set({ asks: moveLater(this.page.get().asks, ask, to) }), this.turnOf(ask));
    const was = this.page.get().asks.sections?.later.find((row) => row.ask === ask)?.back_at ?? null;
    this.putting.set(ask, until);
    move(until);
    const problem = await this.tell(() => this.page.api().later([ask], until), until === null ? NOT_BACK : NOT_LATER);
    // Pressed again since: that press says how it ends.
    if (this.putting.get(ask) !== until) return problem;
    // Its row in the chat says when it is back too.
    if (problem === null) await this.page.read(turnIn(this.page.get().asks, ask)?.chat ?? null);
    if (this.putting.get(ask) !== until) return problem;
    this.putting.delete(ask);
    if (problem !== null) move(was === null ? null : Date.parse(was));
    else this.turnOf(ask);
    return problem;
  }
  /** The chat of this ask says it is the reader's turn while any of its asks is. */
  private turnOf(ask: string): void {
    const turn = turnIn(this.page.get().asks, ask);
    if (turn !== null) this.page.recount(turn.chat, (row) => ({ ...row, waiting_on_you: turn.mine }));
  }
}
