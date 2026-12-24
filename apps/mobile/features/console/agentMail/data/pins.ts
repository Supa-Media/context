/**
 * The chats at the top of the list: those the reader pinned, on whichever device. The server keeps them and answers them
 * with the Inbox; what is pressed here shows at once, over what a read says, until the server has it.
 */

import type { ChatRow } from "./types";

/** What was pressed and is on its way, by chat: the row to pin, or null to unpin. */
export type Pressed = ReadonlyMap<string, ChatRow | null>;

/** The pins as they are drawn: what the server said, with what was pressed since. A new one goes last. */
export function pinsWith(said: readonly ChatRow[], pressed: Pressed): ChatRow[] {
  const known = new Set(said.map((row) => row.chat));
  const more = [...pressed].flatMap(([chat, row]) => (row === null || known.has(chat) ? [] : [row]));
  return [...said.filter((row) => pressed.get(row.chat) !== null), ...more];
}

export const isPinned = (pins: readonly ChatRow[], chat: string): boolean => pins.some((row) => row.chat === chat);

/** The list under the pins: a pinned chat is not listed twice. */
export function unpinned(rows: readonly ChatRow[], pins: readonly ChatRow[]): ChatRow[] {
  const on = new Set(pins.map((row) => row.chat));
  return rows.filter((row) => !on.has(row.chat));
}

export const NOT_PINNED = "That didn’t pin. Try again in a moment.";
export const NOT_UNPINNED = "That didn’t unpin. Try again in a moment.";
