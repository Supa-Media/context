/** What a chat says of itself wherever it is drawn: its row in the list, its face in the narrow column, its place at the top. */

import { troubleWords } from "./botState";
import { chatName, namesOf, seatLine, shownSides } from "./names";
import type { ChatRow, PeopleMap } from "./types";
import { nameOf, NOT_GONE, unreadWords } from "./words";

export type FaceMark = "yours" | "late";

export interface RowSays {
  /** Its whole name. */
  name: string;
  /** The name cut to what a row has room for, with "+9" kept apart. */
  shown: { words: string; more: string | null };
  /** The position of whoever it is with, or "". */
  seat: string;
  /** What is wrong with the bot it is with, or null. */
  trouble: string | null;
  /** Why it is marked, or null. */
  waits: string | null;
  /** The mark for that on a face: the reply arrow for the reader's turn, the clock for a wait that ran late or mail that did not go. */
  mark: FaceMark | null;
  unread: string | null;
  /** All of that, read out. */
  label: string;
}

/** `seat`: whether its position is said. A chat with several has none: one of theirs is not the group's. */
export function rowSays(row: ChatRow, people: PeopleMap, seat: boolean): RowSays {
  const name = row.title ?? namesOf(row.with);
  const waits = row.refused === true ? NOT_GONE : row.waiting_on_you ? "Waiting on you" : row.overdue === true ? `Waiting on ${nameOf(row.waiting_on, people)}` : null;
  const mark = waits === null ? null : row.waiting_on_you && row.refused !== true ? "yours" : "late";
  const sides = shownSides(row.with);
  const title = seat && row.title === null && sides.length === 1 ? seatLine(sides[0]!) : "";
  const trouble = troubleWords(row.with);
  const unread = unreadWords(row);
  const label = [name, title === "" ? null : title, trouble, waits, unread !== null ? `${unread} unread` : row.unread ? "New mail" : null, row.muted === true ? "Muted" : null].filter(Boolean).join(". ");
  return { name, shown: chatName(row.with, row.title), seat: title, trouble, waits, mark, unread, label };
}
