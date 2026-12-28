/** Types for `mailThreads.cjs`; see that file for the states and the reasons. */

import type { MailEvent } from "./mail.cjs";

export interface MailThread {
  id: string;
  /** The opener's time. */
  at: string;
  from: string;
  to: string | null;
  kind: "ask" | "note";
  topic: string | null;
  /** The opener's first words, for a thread with no topic. */
  excerpt: string;
  state: "open" | "waiting" | "answered" | "closed";
  waitingOn: string | null;
  /** When the thread reached its state. */
  since: string;
  lastAt: string;
  replies: number;
  closedBy: string | null;
  reason: string | null;
  /** Closed by itself after 24 quiet hours. */
  auto: boolean;
  /** When an ask was first answered; null until then. */
  answeredAt: string | null;
  /** Who sent the ask it waits on, or whose ask was answered; null for a note. */
  askedBy: string | null;
  /** What the Answer waiting to be accepted said, and who gave it. `waitingOn` is then whoever asked. */
  answer: "done" | "cant" | null;
  answeredBy: string | null;
  /** How many more its opener asked have not answered yet, once one has. */
  stillOwed: number;
  /** Closed at launch as old mail: an untitled ask from before threads, quiet a day. */
  archived?: boolean;
}

export declare const AUTO_CLOSE_MS: number;
export declare const ARCHIVE_QUIET_MS: number;
export declare const THREADS_LAUNCH_AT: string;
export declare const REFUSAL_LIST: number;
/** `place`: the note's path or chat, so a position conversation knows which side each sender is (`mailConversation.cjs`). */
export declare function threadsOf(events: readonly MailEvent[], now?: number, place?: string | null): MailThread[];
/** A bot's plain note to a named reader in a thread already answered or closed: nobody's to answer (SUPA-459). */
export declare function settledLines(events: readonly MailEvent[], place?: string | null): Set<MailEvent>;
export declare function isSettledNote(events: readonly MailEvent[], line: MailEvent, place?: string | null): boolean;
export declare function titleOf(thread: MailThread): string;
export declare function excerptOf(text: string): string;
export declare function cleanTopic(raw: unknown): { topic: string; error?: undefined } | { error: string; topic?: undefined };
export declare function openWithTopic(threads: readonly MailThread[], topic: string): MailThread | undefined;
export declare function likelyThread(threads: readonly MailThread[], text: string): MailThread | null;
export declare function refusalText(threads: readonly MailThread[], text: string): string;
