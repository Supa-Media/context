/** What an ask on the reader says of their assistant: whether it has looked, and why it left the ask to them. */

import type { AskRow } from "./types";

/** The words, or null where nothing is known: an older answer, a review, or an ask on somebody else. */
export function lookedWords(ask: Pick<AskRow, "looked">): string | null {
  if (ask.looked === undefined) return null;
  if (ask.looked === null) return "Not looked at by your assistant yet";
  const { name, why } = ask.looked;
  return why === null ? `Left for you by ${name}` : `Left for you by ${name}: ${why}`;
}
