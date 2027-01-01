/**
 * Answering and closing asks from their rows: which row has its box open, the words in it, and what the last one came
 * to. Held by the page, so words half written are still there after a look at a chat.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { asksInOrder, mineGroups, orderThreads, pageName } from "../data/words";
import { focusFromKeyboard } from "../../../../design/focusModality";
import { keepFocus, pickedIn } from "./keepFocus";
export type Section = keyof ReturnType<typeof mineGroups> | "directs" | "team";
import { NOT_ASIDE, type Aside } from "../data/aside";
import { backWords } from "../data/later";
import { END_WORDS, endsOfAsk, PLAIN_REASON, type Ends } from "../data/ends";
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
  /** What was opened from this row was closed: the keyboard, where it is in use, goes back to it. */
  backTo(ask: string): void;
  /** It is there. */
  arrived(): void;
  words(ask: string, kind: AskKind): string;
  write(ask: string, kind: AskKind, words: string): void;
  /** Why the last of these did not happen, for the box that is open again with its words. */
  problem(ask: string, kind: AskKind): string | null;
  /** Does it: the row goes at once, and comes back with its box open if it would not. `asker` is who is told, by name, or null. */
  send(ask: AskRow, kind: AskKind, asker: string | null): Promise<string | null>;
  /** Puts one off until then, or with null brings them back. It moves at once, and back if it would not. */
  later(ask: AskRow, until: number | null): void;
  /** Puts these topics of `chat` off until then, archives them (`reply`), or with null brings them back, for the reader alone. They move at once, and back, with why in `notDone`, if they would not. `was` is how they were put aside, for rows only a search holds, and `from` where the reader is once it is done, as for `markDone`: the chat, unless said. */
  aside(threads: readonly string[], to: Aside, chat: string, how?: { was?: Aside; from?: string | null }): void;
  /** Ends these topics of `chat` as the reader may (`ends.ts`): done, accepted or taken back. They go at once, and one that would not comes back, with why in `notDone`. `from` is the chat it was done in, or null for Needs you. */
  markDone(threads: readonly string[], chat: string, from: string | null, how?: Ends): void;
  /** The same for one ask of the list that has no topic in mail, such as one asked in a comment. */
  endRow(ask: AskRow, how: "accept" | "take_back"): void;
  /** Answers that the reader can't do what waits on them in this thread, and why, then leaves it. `from` as for `markDone`. Answers the problem in words, or null when it went. */
  cant(thread: string, chat: string, from: string | null, why: string, leave: () => void): Promise<string | null>;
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
  /** How many of the picked ones the reader may end each way. */
  ways: Readonly<Partial<Record<Ends, number>>>;
  /** Ends those of the picked ones that can be ended this way, for the words written for `PICKED` where it needs any. The rows go at once; what would not comes back, still picked, as the others stay. */
  closePicked(how: Ends): void;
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

/** What is said of several ended at once. */
const MANY: Readonly<Record<Ends, { going: (count: number) => string; did: (count: number) => string; not: string }>> = {
  accept: { going: (count) => `Accepting ${count}.`, did: (count) => `${count} accepted.`, not: "not accepted" },
  take_back: { going: (count) => `Taking ${count} back.`, did: (count) => `${count} taken back.`, not: "not taken back" },
  cant: { going: (count) => `Answering ${count}.`, did: (count) => `${count} answered.`, not: "not answered" },
  done: { going: (count) => `Marking ${count} done.`, did: (count) => `${count} done.`, not: "not marked done" },
};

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

/** Where the keyboard goes once these topics of `chat` are gone: the next one there, or from Needs you the next ask. */
function nextTo(store: MailStore, threads: readonly string[], chat: string, from: string | null): string | null {
  if (from === null) {
    const { sections } = store.get().asks;
    const asked = sections === null ? undefined : asksInOrder(sections).find((each) => each.thread === threads[0]);
    return asked === undefined ? null : rowAfter(store, asked.ask);
  }
  const held = store.get().threads[chat];
  // The topics it leaves are those on Open, or on Done.
  const open = held?.open.rows?.some((each) => threads.includes(each.thread)) !== false;
  const rows = open ? orderThreads(held?.open.rows ?? [], (each) => each.back_at !== undefined) : (held?.closed.rows ?? []);
  const last = rows.findIndex((each) => each.thread === threads[threads.length - 1]);
  return [...rows.slice(last + 1), ...rows.slice(0, Math.max(last, 0)).reverse()].find((each) => !threads.includes(each.thread))?.thread ?? TABS;
}

/** The row the keyboard goes to, or with none left in Needs you, what stands in the list's place. */
function onward(to: string | null, setNext: (next: AskActs["next"]) => void): void {
  if (to !== null) setNext({ ask: to, from: null });
  else if (focusFromKeyboard()) keepFocus("agent-mail-to-closed", "agent-mail-asks");
}

/** What is said of topics put aside, or brought back: `moved` where they went to Done or came from it. */
function asideWords(to: readonly Aside[], moved: boolean, now: number): string {
  const [first] = to;
  if (first === "reply") return to.length === 1 ? "Archived." : `${to.length} archived.`;
  if (moved) return to.length === 1 ? "Back in Open." : `${to.length} back in Open.`;
  return typeof first === "number" ? backWords(new Date(first).toISOString(), now) : "Reminder removed.";
}

/** Why it did not happen, after what did not: the plain "try again" is not said twice over. */
const because = (problem: string | null | undefined, plain: string) => (problem == null || problem === plain ? ". Try again in a moment." : `: ${problem}`);

export function useAskActs(store: MailStore, asks: HeldAsks, me: string, now: () => number = Date.now): AskActs {
  const { sections } = asks;
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const picked = useMemo(() => (marked.size === 0 || sections === null ? NOTHING_PICKED : new Set([...sections.you, ...sections.directs, ...sections.team, ...sections.later].map((each) => each.ask).filter((ask) => marked.has(ask)))), [marked, sections]);
  /** The picked ones by how the reader may end them. */
  const byWay = useMemo(() => {
    const ways: Partial<Record<Ends, string[]>> = {};
    if (sections !== null) for (const ask of asksInOrder(sections)) {
      const how = picked.has(ask.ask) ? endsOfAsk(ask, me) : null;
      if (how !== null) (ways[how] ??= []).push(ask.ask);
    }
    return ways;
  }, [picked, sections, me]);
  /** Parts of the list being picked whole, while the rest of them is still being read. */
  const [whole, setWhole] = useState<readonly Section[]>([]);
  useEffect(() => {
    if (whole.length === 0 || sections === null) return;
    setMarked((was) => new Set([...was, ...whole.flatMap((of) => of === "directs" || of === "team" ? [...sections[of]] : mineGroups(sections.you)[of]).filter((each) => endsOfAsk(each, me) !== null).map((each) => each.ask)]));
    if (asks.next === null || asks.failed) setWhole([]);
    else if (!asks.loading) void store.readAsks(true);
  }, [whole, asks, sections, store, me]);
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
    backTo: (ask) => void (focusFromKeyboard() && setNext({ ask, from: null })),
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
    ways: Object.fromEntries(Object.entries(byWay).map(([how, asks]) => [how, asks.length])),
    closePicked: (how) => {
      const asks = byWay[how] ?? [];
      if (asks.length === 0) return;
      setWhole([]);
      setMarked(new Set([...picked].filter((each) => !asks.includes(each))));
      setFailed(null);
      setSaid({ words: asks.length === 1 ? END_WORDS[how].going : MANY[how].going(asks.length) });
      const closing = store.closeAsks(asks, PLAIN_REASON[how] ?? (drafts[key(PICKED, "close")] ?? "").trim(), how === "cant");
      const left = store.get().asks.sections;
      const first = left === null ? undefined : asksInOrder(left)[0];
      onward(first?.ask ?? null, setNext);
      void closing.then((done) => {
        const results = done.ok ? done.results : [];
        const refused = results.filter((each) => each.outcome === "refused");
        const closed = results.length - refused.length;
        if (refused.length > 0) {
          setSaid(null);
          setMarked((was) => new Set([...was, ...refused.map((each) => each.ask)]));
          return setFailed(`${closed === 0 ? "" : `${MANY[how].did(closed)} `}${refused.length === 1 ? "One" : refused.length} ${MANY[how].not}${because(refused[0]!.problem, NOT_CLOSED)}`);
        }
        write(PICKED, "close", "");
        setSaid({ words: `${MANY[how].did(closed)} ${PLAIN_REASON[how] === undefined && results.some((each) => each.told) ? "Whoever asked was told why." : ""}`.trim(), closed: how === "done" ? closedIn(results) : [] });
      });
    },
    later: (ask, until) => {
      const move = (to: number | null, back?: () => void) => {
        setAt(null);
        setNext({ ask: rowAfter(store, ask.ask) ?? ask.ask, from: null });
        setSaid({ words: to === null ? "Back in Needs you." : backWords(new Date(to).toISOString(), now()), back });
        void store.asides.putOff(ask.ask, to).then((problem) => problem !== null && setSaid({ words: `“${ask.topic}”: ${problem}` }));
      };
      move(until, () => move(ask.back_at == null ? null : Date.parse(ask.back_at)));
    },
    aside: (threads, to, chat, { was: known = null, from = chat } = {}) => {
      const was = new Map(threads.map((thread) => [thread, store.asides.of(chat, thread) ?? known]));
      // Those that go to Done, or come from it.
      const gone = threads.filter((thread) => (to === "reply") !== (was.get(thread) === "reply"));
      const { threads: lists, mail } = store.get();
      const topic = [...(lists[chat]?.open.rows ?? []), ...(lists[chat]?.closed.rows ?? [])].find((each) => each.thread === threads[0])?.topic ?? mail[threads[0]!]?.thread?.topic ?? "It";
      const move = (which: ReadonlyMap<string, Aside>, back?: () => void, undoing = false) => {
        // One that stays in its list keeps the keyboard, and one an undo returned has it.
        if (focusFromKeyboard()) {
          const asked = from !== null ? undefined : Object.values(store.get().asks.sections ?? {}).flat().find((each) => each.thread === threads[0])?.ask;
          // The Undo it was pressed on goes: to the topic's row or its ask's, else what is on the page of an open topic, or over a list without it.
          if (undoing) keepFocus(`agent-mail-topic-${threads[0]}`, `agent-mail-ask-${asked}`, "agent-mail-topic-more", "agent-mail-to-topics", "agent-mail-hide", ...pickedIn("agent-mail-topics-tab"), "agent-mail-topics-all");
          // An archived topic's ask stays in Needs you.
          else if (from === null) onward(asked ?? null, setNext);
          else if (gone.length > 0) onward(nextTo(store, gone, chat, chat), setNext);
        }
        const line = { words: asideWords([...which.values()], gone.length > 0, now()), back, chat: from };
        setSaid(line);
        const how = which.get(threads[0]!);
        void store.asides.put(chat, which).then((problem) => {
          if (problem === null) return;
          setSaid((now) => (now === line ? null : now));
          const [one, many] = how === "reply" ? ["isn’t archived", "aren’t archived"] : how === null ? ["isn’t back", "aren’t back"] : ["isn’t put off", "aren’t put off"];
          setNotDone((had) => [...had, `${which.size === 1 ? `“${topic}” ${one}` : `${which.size} topics ${many}`}${because(problem, NOT_ASIDE)}`]);
        });
      };
      move(new Map(threads.map((thread) => [thread, to])), [...was.values()].every((each) => each === to) ? undefined : () => move(was, undefined, true));
    },
    markDone: (threads, chat, from, how = "done") => {
      const rows = orderThreads(store.get().threads[chat]?.open.rows ?? []);
      const nameOfTopic = (thread: string) => rows.find((each) => each.thread === thread)?.topic ?? store.get().mail[thread]?.thread?.topic ?? "It";
      const named = new Map(threads.map((thread) => [thread, `“${nameOfTopic(thread)}”`]));
      if (focusFromKeyboard()) onward(nextTo(store, threads, chat, from), setNext);
      const going = { words: threads.length === 1 ? END_WORDS[how].going : MANY[how].going(threads.length), chat: from };
      setSaid(going);
      /** Those that would not are kept in sight. */
      const each = async (which: readonly string[], act: (thread: string) => Promise<string | null>, not: string, plain: string) => {
        const said = await Promise.all(which.map(async (thread) => ({ thread, problem: await act(thread) })));
        const refused = said.filter((one) => one.problem !== null);
        if (refused.length > 0) setNotDone((was) => [...was, ...refused.map((one) => `${named.get(one.thread)} ${not}${because(one.problem, plain)}`)]);
        return said.filter((one) => one.problem === null).map((one) => one.thread);
      };
      void each(threads, (thread) => store.close(thread, chat), END_WORDS[how].not, NOT_CLOSED).then((done) => {
        // Another may have been marked done since, whose line and Undo stay.
        if (done.length === 0) return setSaid((was) => (was === going ? null : was));
        setSaid({ words: threads.length === 1 ? END_WORDS[how].did : MANY[how].did(done.length), chat: from, back: how !== "done" || !done.every(store.mayReopen) ? undefined : () => {
          setSaid({ words: done.length === 1 ? "Open again." : `${done.length} open again.`, chat: from });
          void each(done, store.reopen.bind(store), "didn’t open again", NOT_REOPENED).then((opened) => opened.length < done.length && setSaid(null));
        } });
      });
    },
    endRow: (ask, how) => {
      onward(rowAfter(store, ask.ask), setNext);
      setSaid({ words: END_WORDS[how].going });
      void store.closeAsks([ask.ask], PLAIN_REASON[how]!, false).then((done) => {
        const result = done.ok ? done.results[0] : undefined;
        if (result !== undefined && result.outcome !== "refused") return setSaid({ words: END_WORDS[how].did });
        setSaid(null);
        if (focusFromKeyboard()) setNext({ ask: ask.ask, from: null });
        const title = ask.topic !== "" || ask.note === null ? ask.topic : pageName(ask.note);
        setNotDone((was) => [...was, `“${title}” ${END_WORDS[how].not}${because(done.ok ? result?.problem : done.problem, NOT_CLOSED)}`]);
      });
    },
    cant: async (thread, chat, from, why, leave) => {
      const next = focusFromKeyboard() ? nextTo(store, [thread], chat, from) : null;
      const sent = await store.reply(thread, why, { cant: true });
      if (!sent.ok) return sent.problem;
      setSaid({ words: END_WORDS.cant.did, chat: from });
      if (next !== null) setNext({ ask: next, from: null });
      leave();
      return null;
    },
    notDone,
    did: (words, chat, back) => setSaid({ words, chat, back }),
    tell: (words) => setNotDone((was) => [...was, words]),
    heard: () => setNotDone([]),
    send: async (ask, kind, asker) => {
      const after = rowAfter(store, ask.ask);
      const cant = kind === "close" && endsOfAsk(ask, me) === "cant";
      const assignment = !ask.escalatedToMe && kind === "close" && ask.by === "assignee" && !ask.interaction?.stale;
      const words = (drafts[key(ask.ask, kind)] ?? "").trim();
      const mine = (was: AskActs["at"]) => was?.ask === ask.ask;
      setRefused(null);
      setAt((was) => (mine(was) ? null : was));
      onward(after, setNext);
      setSaid({ words: assignment ? "Saving your answer." : kind === "close" && !cant ? "Marking it done." : ask.answer !== undefined ? "Asking again." : asker === null ? "Sending your answer." : `Answering ${asker}.` });
      const done = await (kind === "close" ? store.closeAsks([ask.ask], words, cant) : store.answerAsk(ask.ask, words));
      const result = done.ok ? done.results[0] : undefined;
      if (result === undefined || result.outcome === "refused") {
        const problem = (done.ok ? result?.problem : done.problem) ?? (kind === "close" ? NOT_CLOSED : NOT_SENT);
        setRefused({ ask: ask.ask, kind, problem });
        // Another row's box may have been opened meanwhile, and keeps its place: the line says it then.
        const elsewhere = boxed.current !== null;
        setAt((was) => was ?? { ask: ask.ask, kind });
        setSaid(!elsewhere ? null : { words: problem === MAY_HAVE_SENT ? `“${ask.topic}”: ${problem}` : `“${ask.topic}” ${kind === "close" && !cant ? "isn’t marked done" : "wasn’t answered"}${because(problem, kind === "close" ? NOT_CLOSED : NOT_SENT)}` });
        return null;
      }
      write(ask.ask, kind, "");
      const told = result.told && asker !== null && kind === "close" && !cant ? ` ${asker} was told why.` : "";
      setSaid({ words: result.outcome === "already" ? "That one was already done." : assignment ? "Answer saved." : kind === "close" && !cant ? `Done.${told}` : ask.answer !== undefined ? `Asked${asker === null ? "" : ` ${asker}`} again.` : asker === null ? "Answered." : `Answered ${asker}.`, closed: kind === "close" && !cant && done.ok ? closedIn(done.results) : [] });
      return null;
    },
    now,
  }), [at, byWay, drafts, failed, me, next, notDone, now, picked, refused, said, store, write]);
}
