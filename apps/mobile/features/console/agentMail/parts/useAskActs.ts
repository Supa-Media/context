/**
 * Answering and closing asks from their rows: which row has its box open, the words in it, and what the last one came
 * to. Held by the page, so words half written are still there after a look at a chat.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { asksInOrder, orderThreads } from "../data/words";
import { focusFromKeyboard } from "../../../design/focusModality";
import type { Section } from "../data/askList";
import { backWords } from "../data/later";
import type { AskResult, AskRow } from "../data/types";
import { MAY_HAVE_SENT } from "../data/words";
import { NOT_CLOSED, NOT_REOPENED, NOT_SENT, type HeldAsks, type MailStore } from "../data/store";

export type AskKind = "answer" | "close";
/** The boxes a row opens: those two, and a time to pick. */
export type AskBox = AskKind | "when";
/** Whose words the reason for all the picked ones is. */
export const PICKED = "";
/** In place of a topic: the tabs over a chat's topics, where none is left for the keyboard to go to. */
export const TABS = "tabs";
/** How long the line that says what happened stays (UI guide, 6 motion). */
const SAID_MS = 8_000;

export interface AskActs {
  /** The one open box. */
  at: { ask: string; kind: AskBox } | null;
  open(ask: string, kind: AskBox): void;
  shut(): void;
  /** The row the keyboard goes to now that a box is gone: the same one, or the next where the ask left the list. */
  next: { ask: string; from: AskBox | null } | null;
  /** It is there. */
  arrived(): void;
  words(ask: string, kind: AskKind): string;
  write(ask: string, kind: AskKind, words: string): void;
  /** Why the last of these did not happen, for the box that is open again with its words. */
  problem(ask: string, kind: AskKind): string | null;
  /** Does it: the row goes at once, and comes back with its box open if it would not. `asker` is who is told, by name, or null. */
  send(ask: AskRow, kind: AskKind, asker: string | null): Promise<string | null>;
  /** Puts these off until then, or with null brings them back. They move at once, and back if they would not. Done from a chat, `chat` is its key: no row of this list is next, and the line is that chat's. */
  later(asks: readonly AskRow[], until: number | null, chat?: string | null): void;
  /** Marks these topics of `chat` done. They go at once, and one that would not comes back, with why in `notDone`. `from` is the chat it was done in, or null for Needs you. */
  markDone(threads: readonly string[], chat: string, from: string | null): void;
  /** Topics that were not marked done, or not opened again, each with why. They stay until put away. */
  notDone: readonly string[];
  /** Says what was done in this chat, for a few seconds, with what takes it back. */
  did(words: string, chat: string, back?: () => void): void;
  /** Says this there. */
  tell(words: string): void;
  /** Puts those away. */
  heard(): void;
  /** The page's clock, which the times offered are from. */
  now(): number;
  /** The rows picked that are still in the list. While any is, a press on a row picks it. */
  picked: ReadonlySet<string>;
  pick(ask: string): void;
  /** Every ask in this part of the list, reading the rest of it where it isn't all here yet. */
  pickAll(of: Section): void;
  clear(): void;
  /** Close what is picked, for the words written for `PICKED`. The rows go at once; what would not close comes back, still picked. */
  closePicked(): void;
  /** Why some of the last ones closed together came back, or null. */
  failed: string | null;
  /** What just happened, for a few seconds. */
  said: string | null;
  /** The chat it was done in, whose foot says it, or null for Needs you. */
  saidIn: string | null;
  /** Takes back what the line says: opens a close again, or puts an ask back where it was. Null where nothing can be. */
  undo: (() => void) | null;
}

/** What this close itself ended, which an undo opens again: one that was closed already is somebody else's to open. */
const closedIn = (results: readonly AskResult[]) => results.filter((each) => each.outcome === "closed");

const NOTHING_PICKED: ReadonlySet<string> = new Set();

const key = (ask: string, kind: AskKind) => `${kind}:${ask}`;

/** The ask under this one as the list is drawn, or the one over it at the end. */
function rowAfter(store: MailStore, ask: string): string | null {
  const { sections } = store.get().asks;
  if (sections === null) return null;
  const rows = asksInOrder(sections);
  const at = rows.findIndex((each) => each.ask === ask);
  return at === -1 ? null : (rows[at + 1] ?? rows[at - 1])?.ask ?? null;
}

/** Why it did not happen, after what did not: the plain "try again" is not said twice over. */
const because = (problem: string | null | undefined, plain: string) => (problem == null || problem === plain ? ". Try again in a moment." : `: ${problem}`);

export function useAskActs(store: MailStore, asks: HeldAsks, now: () => number = Date.now): AskActs {
  const { sections } = asks;
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const picked = useMemo(() => (marked.size === 0 || sections === null ? NOTHING_PICKED : new Set([...sections.you, ...sections.directs, ...sections.team, ...sections.later].map((each) => each.ask).filter((ask) => marked.has(ask)))), [marked, sections]);
  /** Parts of the list being picked whole, while the rest of them is still being read. */
  const [whole, setWhole] = useState<readonly Section[]>([]);
  useEffect(() => {
    if (whole.length === 0 || sections === null) return;
    setMarked((was) => new Set([...was, ...whole.flatMap((of) => sections[of]).filter((each) => each.settles !== false).map((each) => each.ask)]));
    if (asks.next === null || asks.failed) setWhole([]);
    else if (!asks.loading) void store.readAsks(true);
  }, [whole, asks, sections, store]);
  const [at, setAt] = useState<AskActs["at"]>(null);
  const boxed = useRef(at);
  boxed.current = at;
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const [next, setNext] = useState<AskActs["next"]>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ ask: string; kind: AskKind; problem: string } | null>(null);
  const [said, setSaid] = useState<{ words: string; closed?: readonly AskResult[]; back?: () => void; chat?: string | null } | null>(null);
  const [notDone, setNotDone] = useState<readonly string[]>([]);
  useEffect(() => {
    if (said === null) return;
    const timer = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const write = useCallback((ask: string, kind: AskKind, words: string) => setDrafts((was) => ({ ...was, [key(ask, kind)]: words })), []);
  // The same one until something in it changes, so a press elsewhere on the page draws no row again.
  return useMemo(() => ({
    at,
    open: (ask, kind) => {
      setSaid(null);
      setRefused(null);
      setAt({ ask, kind });
    },
    shut: () => {
      setNext(at === null ? null : { ask: at.ask, from: at.kind });
      setAt(null);
    },
    next,
    arrived: () => setNext(null),
    words: (ask, kind) => drafts[key(ask, kind)] ?? "",
    write,
    problem: (ask, kind) => (refused?.ask === ask && refused.kind === kind ? refused.problem : null),
    said: said?.words ?? null,
    saidIn: said?.chat ?? null,
    undo: said?.back !== undefined ? said.back : said?.closed === undefined || said.closed.length === 0 ? null : () => {
      const closed = said.closed!;
      setSaid({ words: closed.length === 1 ? "Opening it again." : `Opening ${closed.length} again.` });
      setNext({ ask: closed[0]!.ask, from: null });
      void store.undoClose(closed).then((results) => {
        const refused = results.filter((each) => each.outcome === "refused");
        const opened = results.length - refused.length;
        const back = results.length === 1 ? "Open again." : `${opened} open again.`;
        setSaid({ words: refused.length === 0 ? back : `${opened === 0 ? "" : `${back} `}${results.length === 1 ? "It" : refused.length === 1 ? "One" : refused.length} stayed closed${because(refused[0]!.problem, NOT_REOPENED)}` });
      });
    },
    picked,
    failed,
    pick: (ask) => {
      setAt(null);
      setSaid(null);
      setFailed(null);
      setWhole([]);
      setMarked(new Set(picked.has(ask) ? [...picked].filter((each) => each !== ask) : [...picked, ask]));
    },
    pickAll: (of) => setWhole((was) => [...was, of]),
    clear: () => {
      setWhole([]);
      setMarked(new Set());
      setFailed(null);
    },
    closePicked: () => {
      const asks = [...picked];
      setWhole([]);
      setMarked(new Set());
      setFailed(null);
      setSaid({ words: `Marking ${asks.length} done.` });
      const closing = store.closeAsks(asks, (drafts[key(PICKED, "close")] ?? "").trim());
      const left = store.get().asks.sections;
      const first = left === null ? undefined : asksInOrder(left)[0];
      if (first !== undefined) setNext({ ask: first.ask, from: null });
      void closing.then((done) => {
        const results = done.ok ? done.results : [];
        const refused = results.filter((each) => each.outcome === "refused");
        const closed = results.length - refused.length;
        if (refused.length > 0) {
          setSaid(null);
          setMarked((was) => new Set([...was, ...refused.map((each) => each.ask)]));
          return setFailed(`${closed === 0 ? "" : `${closed} done. `}${refused.length === 1 ? "One" : refused.length} not marked done${because(refused[0]!.problem, NOT_CLOSED)}`);
        }
        write(PICKED, "close", "");
        setSaid({ words: `${closed} done. ${results.some((each) => each.told) ? "Whoever asked was told why." : ""}`.trim(), closed: closedIn(results) });
      });
    },
    later: (asks, until, chat = null) => {
      const move = (to: (ask: AskRow) => number | null, back?: () => void) => {
        const first = to(asks[0]!);
        if (chat === null) {
          setAt(null);
          setNext({ ask: rowAfter(store, asks[0]!.ask) ?? asks[0]!.ask, from: null });
        }
        setSaid({ words: first === null ? "Back in Your turn." : backWords(new Date(first).toISOString(), now()), back, chat });
        for (const ask of asks) void store.putOff(ask.ask, to(ask)).then((problem) => problem !== null && setSaid({ words: `“${ask.topic}”: ${problem}`, chat }));
      };
      move(() => until, () => move((ask) => (ask.back_at == null ? null : Date.parse(ask.back_at))));
    },
    markDone: (threads, chat, from) => {
      const rows = orderThreads(store.get().threads[chat]?.open.rows ?? []);
      const nameOfTopic = (thread: string) => rows.find((each) => each.thread === thread)?.topic ?? store.get().mail[thread]?.thread?.topic ?? "It";
      const named = new Map(threads.map((thread) => [thread, `“${nameOfTopic(thread)}”`]));
      if (focusFromKeyboard()) {
        const last = rows.findIndex((each) => each.thread === threads[threads.length - 1]);
        const left = [...rows.slice(last + 1), ...rows.slice(0, Math.max(last, 0)).reverse()].find((each) => !threads.includes(each.thread));
        const sections = store.get().asks.sections;
        const asked = sections === null ? undefined : asksInOrder(sections).find((each) => each.thread === threads[0]);
        const to = from !== null ? (left?.thread ?? TABS) : asked === undefined ? null : rowAfter(store, asked.ask);
        if (to !== null) setNext({ ask: to, from: null });
      }
      const going = { words: threads.length === 1 ? "Marking it done." : `Marking ${threads.length} done.`, chat: from };
      setSaid(going);
      /** Those that would not are kept in sight. */
      const each = async (which: readonly string[], act: (thread: string) => Promise<string | null>, not: string, plain: string) => {
        const said = await Promise.all(which.map(async (thread) => ({ thread, problem: await act(thread) })));
        const refused = said.filter((one) => one.problem !== null);
        if (refused.length > 0) setNotDone((was) => [...was, ...refused.map((one) => `${named.get(one.thread)} ${not}${because(one.problem, plain)}`)]);
        return said.filter((one) => one.problem === null).map((one) => one.thread);
      };
      void each(threads, (thread) => store.close(thread, chat), "isn’t marked done", NOT_CLOSED).then((done) => {
        // Another may have been marked done since, whose line and Undo stay.
        if (done.length === 0) return setSaid((was) => (was === going ? null : was));
        setSaid({ words: threads.length === 1 ? "Done." : `${done.length} done.`, chat: from, back: !done.every(store.mayReopen) ? undefined : () => {
          setSaid({ words: done.length === 1 ? "Open again." : `${done.length} open again.`, chat: from });
          void each(done, store.reopen.bind(store), "didn’t open again", NOT_REOPENED).then((opened) => opened.length < done.length && setSaid(null));
        } });
      });
    },
    notDone,
    did: (words, chat, back) => setSaid({ words, chat, back }),
    tell: (words) => setNotDone((was) => [...was, words]),
    heard: () => setNotDone([]),
    send: async (ask, kind, asker) => {
      const after = rowAfter(store, ask.ask);
      const words = (drafts[key(ask.ask, kind)] ?? "").trim();
      const mine = (was: AskActs["at"]) => was?.ask === ask.ask;
      setRefused(null);
      setAt((was) => (mine(was) ? null : was));
      if (after !== null) setNext({ ask: after, from: null });
      setSaid({ words: kind === "close" ? "Marking it done." : asker === null ? "Sending your answer." : `Answering ${asker}.` });
      const done = await (kind === "close" ? store.closeAsks([ask.ask], words) : store.answerAsk(ask.ask, words));
      const result = done.ok ? done.results[0] : undefined;
      if (result === undefined || result.outcome === "refused") {
        const problem = (done.ok ? result?.problem : done.problem) ?? (kind === "close" ? NOT_CLOSED : NOT_SENT);
        setRefused({ ask: ask.ask, kind, problem });
        // Another row's box may have been opened meanwhile, and keeps its place: the line says it then.
        const elsewhere = boxed.current !== null;
        setAt((was) => was ?? { ask: ask.ask, kind });
        setSaid(!elsewhere ? null : { words: problem === MAY_HAVE_SENT ? `“${ask.topic}”: ${problem}` : `“${ask.topic}” ${kind === "close" ? "isn’t marked done" : "wasn’t answered"}${because(problem, kind === "close" ? NOT_CLOSED : NOT_SENT)}` });
        return null;
      }
      write(ask.ask, kind, "");
      const told = result.told && asker !== null && kind === "close" ? ` ${asker} was told why.` : "";
      setSaid({ words: result.outcome === "already" ? "That one was already done." : kind === "close" ? `Done.${told}` : asker === null ? "Answered." : `Answered ${asker}.`, closed: kind === "close" && done.ok ? closedIn(done.results) : [] });
      return null;
    },
    now,
  }), [at, drafts, failed, next, notDone, now, picked, refused, said, store, write]);
}
