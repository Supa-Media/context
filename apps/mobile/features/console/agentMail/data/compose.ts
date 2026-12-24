/**
 * A draft as the Markdown its message is: each quote as `> its words` with the note written on it under it, then the
 * words of the message, then one line for each file. A bot reads the same words the reader saw.
 */

import { noteFileEmbed } from "@context/shared/src/noteFiles.cjs";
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
