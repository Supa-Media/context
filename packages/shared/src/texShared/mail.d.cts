/** Types for `mail.cjs`; see that file for the format and the reasons. */

import type { CommentChange, CommentsBlock } from "./comments.cjs";

/** `ack`, `close` and `topic` are about a thread (`SILENT_KINDS`): they wake nobody and answer nobody. */
export type MailKind = "note" | "ask" | "interrupt" | "ack" | "close" | "topic";

export interface MailEvent {
  at: string;
  /** A joined name, or a person's `@handle`. */
  from: string;
  /** The app an agent wrote from, or null for a person. */
  app: string | null;
  /** `left`: the name left the note's mail (`write { action: "mail", args: { leave: true } }`). */
  kind: "joined" | "left" | "mail";
  /** `everyone` or a joined name; null for a join or a leave. */
  to: string | null;
  /** `note` when untagged; null for a join. */
  mailKind: MailKind | null;
  /** The share of its sender's weekly usage the work took, `[used N%]`; null when the line says none. */
  used: number | null;
  /** The time of the message this one answers, `[re <at>]`: its thread's root; null when it answers nobody. */
  replyTo: string | null;
  /** The thread a mail line is in (`t_8f2`): its own id when it opens one; absent on a join. */
  thread?: string;
  /** An opener's topic (`[topic: …]` at the start of its text); null on a reply or an opener without one. */
  topic?: string | null;
  /** The other positions a line to a position is owed by (`[also: role:pos-5, …]` after its topic); absent when none. */
  also?: string[];
  /** What this reply says came of the ask it answers; absent on any other line. */
  answer?: "done" | "cant";
  /** An `ack` that accepts one answer where somebody else still owes theirs. */
  accepted?: boolean;
  /** The person an ask to everyone is on (`[asks @seyi]`), where their handle can't be its reader. */
  asks?: string;
  text: string;
  /** The entry's lines in the file, `[start, end)`. */
  start: number;
  end: number;
}

export declare const MAIL_INFO: "mail";
export declare const EVERYONE: "everyone";
export declare const MAIL_KINDS: readonly ["note", "ask", "interrupt", "ack", "close", "topic"];
export declare const SILENT_KINDS: readonly ["ack", "close", "topic"];
export declare const MAX_TOPIC: 80;
export declare function threadIdOf(at: string, salt?: number): string;
export declare function topicOf(text: string): string | null;
/** What an Answer's text says came of the ask, or null for a line that is no Answer (`[answer]`, `[answer: can't]`). */
export declare function asksOf(text: string): string | null;
export declare function answerOf(text: string): "done" | "cant" | null;
/** A message's own words, without the tag that makes it an Answer or an Accept. */
export declare function withoutAnswerTag(text: string): string;
/** Whether a message's text says it is an approval (`[approval]` after its topic). */
export declare function approvalOf(text: string): boolean;
export declare function alsoOf(text: string, to?: string | null): string[];
export declare const MAX_ALSO: 8;
export declare const MAX_ASK_DEPTH: 3;
export declare const MAX_PER_PAIR_PER_HOUR: 20;
export declare const MAX_USED: 100;
export declare function findMailBlock(text: string): CommentsBlock | null;
export declare function parseMail(text: string): { block: CommentsBlock | null; events: MailEvent[] };
export declare function mailName(raw: unknown): string | null;
export declare function appName(raw: unknown): string | null;
export declare function appWithOwner(raw: unknown, owner: unknown): string | null;
export declare function splitApp(signed: unknown): { app: string | null; owner: string | null };
export declare function appendMail(
  text: string,
  entry: { at?: string; from: string; app?: string | null; kind: "joined" | "left" | "mail"; to?: string; text?: string; mailKind?: MailKind; used?: number | null; replyTo?: string | null; also?: string | string[] | null; approval?: boolean; answer?: "done" | "cant"; accepted?: boolean; asks?: string },
): { changes: CommentChange[]; error?: undefined } | { error: string; changes?: undefined };
export declare function stripMail(text: string): string;
export declare function newFor(events: MailEvent[], name: string, since: string | null): MailEvent[];
export declare function describeEntry(event: MailEvent): string;
/** The names in the note's mail now: whose newest join or leave line is a join. */
export declare function joinedNames(events: readonly MailEvent[]): string[];
export declare function pairCount(
  events: MailEvent[],
  from: string,
  to: string,
  nowMs: number,
  windowMs?: number,
): number;
export declare function askDepth(events: MailEvent[], from: string): number;
/** The newest ask still waiting for an answer, or null. */
/** `place`: the note's path or chat, so a position conversation knows which side each sender is (`mailConversation.cjs`). */
export declare function openAsk(events: readonly MailEvent[], place?: string | null): { at: string; from: string; to: string } | null;
