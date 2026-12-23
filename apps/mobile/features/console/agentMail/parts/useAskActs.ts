/**
 * Answering and closing asks from their rows: which row has its box open, the words in it, and what the last one came
 * to. Held by the page, so words half written are still there after a look at a chat.
 */

import { useCallback, useEffect, useState } from "react";
import { orderAsks } from "../data/words";
import type { AskRow } from "../data/types";
import { NOT_CLOSED, NOT_SENT, type MailStore } from "../data/store";

export type AskKind = "answer" | "close";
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
  /** What just happened, for a few seconds. */
  said: string | null;
}

const key = (ask: string, kind: AskKind) => `${kind}:${ask}`;

/** The ask under this one as the list is drawn, or the one over it at the end. */
function rowAfter(store: MailStore, ask: string): string | null {
  const { sections } = store.get().asks;
  if (sections === null) return null;
  const rows = [sections.you, sections.directs, sections.team].flatMap(orderAsks);
  const at = rows.findIndex((each) => each.ask === ask);
  return at === -1 ? null : (rows[at + 1] ?? rows[at - 1])?.ask ?? null;
}

export function useAskActs(store: MailStore): AskActs {
  const [at, setAt] = useState<AskActs["at"]>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const [next, setNext] = useState<AskActs["next"]>(null);
  const [said, setSaid] = useState<{ words: string } | null>(null);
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
      setSaid({ words: result.outcome === "already" ? "That one was already closed." : kind === "close" ? `Closed.${told}` : asker === null ? "Answered." : `Answered ${asker}.` });
      return null;
    },
  };
}
