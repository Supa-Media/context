/**
 * Answering and closing asks from their rows: which row has its box open, the words in it, and what the last one came
 * to. Held by the page, so words half written are still there after a look at a chat.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { orderAsks } from "../data/words";
import type { Section } from "../data/askList";
import type { AskResult, AskRow } from "../data/types";
import { NOT_CLOSED, NOT_REOPENED, NOT_SENT, type HeldAsks, type MailStore } from "../data/store";

export type AskKind = "answer" | "close";
/** Whose words the reason for all the picked ones is. */
export const PICKED = "";
/** How long the line that says what happened stays (UI guide, 6 motion). */
const SAID_MS = 8_000;

export interface AskActs {
  /** The one open box. */
  at: { ask: string; kind: AskKind } | null;
  open(ask: string, kind: AskKind): void;
  shut(): void;
  /** The row the keyboard goes to now that a box is gone: the same one, or the next where the ask left the list. */
  next: { ask: string; from: AskKind | null } | null;
  /** It is there. */
  arrived(): void;
  words(ask: string, kind: AskKind): string;
  write(ask: string, kind: AskKind, words: string): void;
  /** Does it; answers why not, in words, or null. `asker` is who is told, by name, or null. */
  send(ask: AskRow, kind: AskKind, asker: string | null): Promise<string | null>;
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
  /** Opens what the last close closed again, while its line shows, or null. */
  undo: (() => void) | null;
}

/** What this close itself ended, which an undo opens again: one that was closed already is somebody else's to open. */
const closedIn = (results: readonly AskResult[]) => results.filter((each) => each.outcome === "closed");

const key = (ask: string, kind: AskKind) => `${kind}:${ask}`;

/** The ask under this one as the list is drawn, or the one over it at the end. */
function rowAfter(store: MailStore, ask: string): string | null {
  const { sections } = store.get().asks;
  if (sections === null) return null;
  const rows = [sections.you, sections.directs, sections.team].flatMap(orderAsks);
  const at = rows.findIndex((each) => each.ask === ask);
  return at === -1 ? null : (rows[at + 1] ?? rows[at - 1])?.ask ?? null;
}

/** Why it did not happen, after what did not: the plain "try again" is not said twice over. */
const because = (problem: string | null | undefined, plain: string) => (problem == null || problem === plain ? ". Try again in a moment." : `: ${problem}`);

export function useAskActs(store: MailStore, asks: HeldAsks): AskActs {
  const { sections } = asks;
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const picked = useMemo(() => new Set(marked.size === 0 || sections === null ? [] : [...sections.you, ...sections.directs, ...sections.team].map((each) => each.ask).filter((ask) => marked.has(ask))), [marked, sections]);
  /** Parts of the list being picked whole, while the rest of them is still being read. */
  const [whole, setWhole] = useState<readonly Section[]>([]);
  useEffect(() => {
    if (whole.length === 0 || sections === null) return;
    setMarked((was) => new Set([...was, ...whole.flatMap((of) => sections[of]).filter((each) => each.settles !== false).map((each) => each.ask)]));
    if (asks.next === null || asks.failed) setWhole([]);
    else if (!asks.loading) void store.readAsks(true);
  }, [whole, asks, sections, store]);
  const [at, setAt] = useState<AskActs["at"]>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const [next, setNext] = useState<AskActs["next"]>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState<{ words: string; closed?: readonly AskResult[] } | null>(null);
  useEffect(() => {
    if (said === null) return;
    const timer = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const write = useCallback((ask: string, kind: AskKind, words: string) => setDrafts((was) => ({ ...was, [key(ask, kind)]: words })), []);
  return {
    at,
    open: (ask, kind) => {
      setSaid(null);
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
    said: said?.words ?? null,
    undo: said?.closed === undefined || said.closed.length === 0 ? null : () => {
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
      setSaid({ words: `Closing ${asks.length}.` });
      const closing = store.closeAsks(asks, (drafts[key(PICKED, "close")] ?? "").trim(), { ahead: true });
      const left = store.get().asks.sections;
      const first = left === null ? undefined : [left.you, left.directs, left.team].flatMap(orderAsks)[0];
      if (first !== undefined) setNext({ ask: first.ask, from: null });
      void closing.then((done) => {
        const results = done.ok ? done.results : [];
        const refused = results.filter((each) => each.outcome === "refused");
        const closed = results.length - refused.length;
        if (refused.length > 0) {
          setSaid(null);
          setMarked((was) => new Set([...was, ...refused.map((each) => each.ask)]));
          return setFailed(`${closed === 0 ? "" : `${closed} closed. `}${refused.length === 1 ? "One" : refused.length} didn’t close${because(refused[0]!.problem, NOT_CLOSED)}`);
        }
        write(PICKED, "close", "");
        setSaid({ words: `Closed ${closed}. ${results.some((each) => each.told) ? "Whoever asked was told why." : ""}`.trim(), closed: closedIn(results) });
      });
    },
    send: async (ask, kind, asker) => {
      const after = rowAfter(store, ask.ask);
      const words = (drafts[key(ask.ask, kind)] ?? "").trim();
      const done = kind === "close" ? await store.closeAsks([ask.ask], words) : await store.answerAsk(ask.ask, words);
      if (!done.ok) return done.problem;
      const [result] = done.results;
      if (result === undefined || result.outcome === "refused") return result?.problem ?? (kind === "close" ? NOT_CLOSED : NOT_SENT);
      write(ask.ask, kind, "");
      // Another row's box may have been opened while this one was on its way.
      setAt((was) => (was?.ask === ask.ask ? null : was));
      if (after !== null) setNext({ ask: after, from: null });
      const told = result.told && asker !== null ? (kind === "close" ? ` ${asker} was told why.` : "") : "";
      setSaid({ words: result.outcome === "already" ? "That one was already closed." : kind === "close" ? `Closed.${told}` : asker === null ? "Answered." : `Answered ${asker}.`, closed: kind === "close" ? closedIn(done.results) : [] });
      return null;
    },
  };
}
