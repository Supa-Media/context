/** What an ask on the reader says of their assistant: whether it has looked, and why it left the ask to them. */

import type { AskRow } from "./types";

/** The line, `why` said apart since it is what the reader opens the list for. Null where nothing is known: an older answer, a review, or an ask on somebody else. */
export function lookedWords(ask: Pick<AskRow, "looked">): { words: string; why: string | null } | null {
  if (ask.looked === undefined) return null;
  if (ask.looked === null) return { words: "Assistant hasn’t looked yet", why: null };
  const { name, why } = ask.looked;
  return { words: `Left for you by ${name}`, why };
}
