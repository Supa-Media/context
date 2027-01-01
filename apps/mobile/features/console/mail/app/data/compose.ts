/**
 * A draft as the Markdown its message is: each quote as `> its words` with the note written on it under it, then the
 * words of the message, then one line for each file. A bot reads the same words the reader saw.
 */

import { noteFileEmbed } from "@context/shared/src/noteFiles.cjs";
import { chatPlainText } from "../../../../tex/chat/appChatMarkdown";
import type { Upload } from "./attachments";

/** Words picked out of a message, and what the reader wrote on them. */
export interface Quote {
  id: string;
  words: string;
  /** "" where the words were added alone. */
  note: string;
}
export interface Draft {
  subject: string;
  words: string;
  quotes?: readonly Quote[];
  files?: readonly Upload[];
  /** Who in a group it asks, where the writer picked (`asking.ts`). */
  to?: readonly string[];
  /** Why they can't do what is asked, written in place of a reply. */
  why?: string;
}
export const NO_DRAFT: Draft = { subject: "", words: "" };

/** The most one message holds, as the server counts it. */
export const MOST_WORDS = 4_000;

/** Words copied off the page as lines a quote can carry: no blank runs, no trailing spaces. */
export const quotable = (words: string): string => words.replace(/\r\n?/g, "\n").replace(/[ \t\u00a0]+\n/g, "\n").replace(/\n{2,}/g, "\n").trim();

const quoted = ({ words, note }: Quote): string => {
  const lines = words.split("\n").map((line) => `> ${line}`).join("\n");
  return note.trim() === "" ? lines : `${lines}\n\n${note.trim()}`;
};

export function composed(draft: Draft): string {
  const files = (draft.files ?? []).flatMap((each) => (each.state.is === "stored" ? [noteFileEmbed(each.state.leaf, each.name)] : []));
  return [...(draft.quotes ?? []).map(quoted), draft.words.trim(), files.join("\n")].filter((part) => part !== "").join("\n\n");
}

/** The most of a first line that names a topic. */
const SUBJECT_LONG = 72;

/**
 * What a new topic is called: the subject given, else the first line of what was typed, else what was written on a
 * quote or the quote itself, else the first file's name. Never the Markdown the message is sent as.
 */
export function topicOf(draft: Draft): string {
  const given = draft.subject.trim();
  if (given !== "") return given;
  const said = [draft.words, ...(draft.quotes ?? []).flatMap((each) => [each.note, each.words])];
  const line = said.flatMap((each) => each.split("\n")).map((each) => chatPlainText(each).replace(/\s+/g, " ").trim()).find((each) => each !== "");
  const first = line ?? draft.files?.[0]?.name ?? "No subject";
  return first.length <= SUBJECT_LONG ? first : `${first.slice(0, SUBJECT_LONG).replace(/\s+\S*$/, "")}…`;
}

export const tooLong = (text: string): string | null => (text.length <= MOST_WORDS ? null : `This is ${text.length.toLocaleString("en-US")} characters, and a message holds ${MOST_WORDS.toLocaleString("en-US")}. Shorten it to send.`);

const FENCE = /^\s*(?:```|~~~)/;

/** A message's text cut into what it quotes and what it says, in order. A `>` inside code is code. */
export function quoteParts(text: string): { quote: boolean; text: string }[] {
  const parts: { quote: boolean; lines: string[] }[] = [];
  let code = false;
  for (const line of text.split("\n")) {
    const quote = !code && /^ {0,3}>/.test(line);
    if (!quote && FENCE.test(line)) code = !code;
    const last = parts[parts.length - 1];
    const own = quote ? line.replace(/^ {0,3}> ?/, "") : line;
    if (last !== undefined && last.quote === quote) last.lines.push(own);
    else parts.push({ quote, lines: [own] });
  }
  return parts.map(({ quote, lines }) => ({ quote, text: lines.join("\n") })).filter((part) => part.text.trim() !== "");
}
