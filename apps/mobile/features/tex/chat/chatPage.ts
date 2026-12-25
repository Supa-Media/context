import { createContext, useContext, useState } from "react";
import { isPending, openAskRow, type ChatLine } from "./appChatGateway";

/**
 * Whether the chat is a page of the phone rather than a panel beside something else (the mock approved on 2026-12-24):
 * Tex's words stand on the page with no bubble round them, words are 16, and the box is a round one with its own Send.
 */
export const ChatOnPage = createContext(false);
export const useChatOnPage = (): boolean => useContext(ChatOnPage);

/** Quiet for this long and what is said next is a new talk. */
export const TALK_GAP_MS = 60 * 60_000;

/**
 * There is one chat with Tex, the same as the person's texts, and it never ends. The phone's Tex tab opens on the talk
 * going on now, if there is one, and on a greeting if there is not: this is the last line before that talk, or `null`
 * when every line belongs to it. A question of Tex's that still waits is part of it however old it is.
 */
export function lineBeforeTalk(lines: readonly ChatLine[], now: number): string | null {
  const keys = lines.map(lineKey);
  let from = lines.length;
  let later = now;
  while (from > 0 && later - lines[from - 1]!.at < TALK_GAP_MS) {
    from -= 1;
    later = lines[from]!.at;
  }
  const ask = openAskRow(lines);
  if (ask !== null) from = Math.min(from, keys.indexOf(ask.id));
  return from === 0 ? null : keys[from - 1]!;
}

const lineKey = (line: ChatLine): string => (isPending(line) ? line.localId : line.id);

/** Which part of the chat is on screen. */
export interface Talk {
  /** Counts the times a new talk was begun with the New key. */
  begun: number;
  /** Everything said, earlier talks with it. */
  whole: boolean;
}

/** The lines of the talk on screen. With no `talk`, or before the chat has been read, all of them. */
export function useTalkLines(lines: readonly ChatLine[], talk: Talk | undefined, listed: boolean): readonly ChatLine[] {
  const [cut, setCut] = useState<{ begun: number; before: string | null } | null>(null);
  if (talk === undefined) return lines;
  if (listed && (cut === null || cut.begun !== talk.begun)) {
    // The first time it is read, the talk going on now; after New, nothing said so far.
    const before = cut === null && talk.begun === 0 ? lineBeforeTalk(lines, Date.now()) : lines.length === 0 ? null : lineKey(lines[lines.length - 1]!);
    setCut({ begun: talk.begun, before });
  }
  if (talk.whole) return lines;
  if (cut === null) return NONE;
  if (cut.before === null) return lines;
  const at = lines.findIndex((line) => lineKey(line) === cut.before);
  // The line it was cut after can be gone: a text of the reader's own gets another id once it is sent.
  return at === -1 ? lines : lines.slice(at + 1);
}

const NONE: readonly ChatLine[] = [];
