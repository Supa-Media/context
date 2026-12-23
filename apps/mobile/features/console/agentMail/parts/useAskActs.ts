/**
 * Answering and closing asks from their rows: which row has its box open, the words in it, and what the last one came
 * to. Held by the page, so words half written are still there after a look at a chat.
 */

import { useCallback, useEffect, useState } from "react";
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
  words(ask: string, kind: AskKind): string;
  write(ask: string, kind: AskKind, words: string): void;
  /** Does it; answers why not, in words, or null. `asker` is who is told, by name, or null. */
  send(ask: AskRow, kind: AskKind, asker: string | null): Promise<string | null>;
  /** What just happened, for a few seconds. */
  said: string | null;
}

const key = (ask: string, kind: AskKind) => `${kind}:${ask}`;

export function useAskActs(store: MailStore): AskActs {
  const [at, setAt] = useState<AskActs["at"]>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const [said, setSaid] = useState<{ words: string } | null>(null);
  useEffect(() => {
    if (said === null) return;
    const timer = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const write = useCallback((ask: string, kind: AskKind, words: string) => setDrafts((was) => ({ ...was, [key(ask, kind)]: words })), []);
  return {
    at,
    open: (ask, kind) => setAt({ ask, kind }),
    shut: () => setAt(null),
    words: (ask, kind) => drafts[key(ask, kind)] ?? "",
    write,
    said: said?.words ?? null,
    send: async (ask, kind, asker) => {
      const words = (drafts[key(ask.ask, kind)] ?? "").trim();
      const done = kind === "close" ? await store.closeAsks([ask.ask], words) : await store.answerAsk(ask.ask, words);
      if (!done.ok) return done.problem;
      const [result] = done.results;
      if (result === undefined || result.outcome === "refused") return result?.problem ?? (kind === "close" ? NOT_CLOSED : NOT_SENT);
      write(ask.ask, kind, "");
      // Another row's box may have been opened while this one was on its way.
      setAt((was) => (was?.ask === ask.ask ? null : was));
      const told = result.told && asker !== null ? (kind === "close" ? ` ${asker} was told why.` : "") : "";
      setSaid({ words: result.outcome === "already" ? "That one was already closed." : kind === "close" ? `Closed.${told}` : asker === null ? "Answered." : `Answered ${asker}.` });
      return null;
    },
  };
}
