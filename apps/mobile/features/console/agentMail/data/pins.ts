/**
 * The chats at the top of the list: those the reader pinned or put in a section, on whichever device. The server keeps them and answers them
 * with the Inbox; what is pressed here shows at once, over what a read says, until the server has it.
 */

import type { ChatRow } from "./types";

/** What was pressed and is on its way, by chat: the row to pin, or null to unpin. */
export type Pressed = ReadonlyMap<string, ChatRow | null>;

/** The pins as they are drawn: what the server said, with what was pressed since. A new one, or one moved, goes last. */
export function pinsWith(said: readonly ChatRow[], pressed: Pressed): ChatRow[] {
  const at = new Map(said.map((row) => [row.chat, row.filed]));
  const stays = (row: ChatRow) => !pressed.has(row.chat) || (pressed.get(row.chat) !== null && pressed.get(row.chat)!.filed === row.filed);
  const more = [...pressed].flatMap(([chat, row]) => (row === null || (at.has(chat) && at.get(chat) === row.filed) ? [] : [row]));
  return [...said.filter(stays), ...more];
}

/** The pins under their headings: those only pinned, then each section by its name, so none moves as chats come and go. */
export function sectionsOf(pins: readonly ChatRow[]): { pinned: ChatRow[]; sections: { name: string; rows: ChatRow[] }[] } {
  const by = new Map<string, ChatRow[]>();
  const pinned: ChatRow[] = [];
  for (const row of pins) {
    if (row.filed === undefined) pinned.push(row);
    else by.set(row.filed, [...(by.get(row.filed) ?? []), row]);
  }
  return { pinned, sections: [...by].map(([name, rows]) => ({ name, rows })).sort((a, b) => a.name.localeCompare(b.name)) };
}

/** A section's name as the server keeps it: one line, and theirs already where only the letters' case differs. */
export const MAX_SECTION_NAME = 40;
export function sectionNamed(said: string, have: readonly string[]): string | null {
  const name = said.replace(/\s+/g, " ").trim();
  if (name === "" || [...name].length > MAX_SECTION_NAME) return null;
  return have.find((each) => each.toLowerCase() === name.toLowerCase()) ?? name;
}

/** The list under the pins and sections: a chat in one is not listed twice. */
export function unpinned(rows: readonly ChatRow[], pins: readonly ChatRow[]): ChatRow[] {
  const on = new Set(pins.map((row) => row.chat));
  return rows.filter((row) => !on.has(row.chat));
}

export const NOT_PINNED = "That didn’t pin. Try again in a moment.";
export const NOT_UNPINNED = "That didn’t unpin. Try again in a moment.";
export const NOT_MOVED = "That didn’t move. Try again in a moment.";
