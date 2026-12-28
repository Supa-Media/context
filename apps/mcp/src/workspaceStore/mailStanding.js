/**
 * What an Answer or an Accept leaves owed, as its line is noticed (SUPA-493, `docs/decisions/note-mail-four-messages.md`). A thread's own
 * lines say it (`mailThreads.cjs`), so nothing else is kept: an Answer is owed an Accept by whoever asked, or, where
 * it answered a question back, it hands the ask above it back to whoever still owes that one.
 */
import mailThreads from "../../../../packages/shared/src/texShared/mailThreads.cjs";
import { chart, seatOf } from "./positionMail.js";

const { threadsOf } = mailThreads;

const threadAt = (events, count, line, path) => threadsOf(events.slice(0, count), Number.NaN, path).find((thread) => thread.id === line.thread) ?? null;

/** What this Answer leaves its reader owing: "accept", "ask" for the ask above it, or null for any other line. */
export function owesAfter(events, line, path) {
  if (line.answer === undefined) return null;
  const thread = threadAt(events, events.indexOf(line) + 1, line, path);
  return thread?.state !== "waiting" ? null : thread.answer !== null ? "accept" : "ask";
}

/** What an Accept that takes an ask back before its Answer starts with (`tools/notes/fourMessages.js`). */
export const TAKEN_BACK = "Taken back";

/** The bot told to stop by this line: its asker took the ask back before it was answered. Null for any other close. */
export function toldToStop(sql, events, line, path) {
  if (line.mailKind !== "close" || !line.text.startsWith(TAKEN_BACK)) return null;
  const thread = threadAt(events, events.indexOf(line), line, path);
  if (thread?.state !== "waiting" || thread.answer !== null || typeof thread.waitingOn !== "string" || thread.askedBy !== line.from || thread.waitingOn.startsWith("@")) return null;
  if (!thread.waitingOn.startsWith("role:")) return thread.waitingOn;
  const seat = seatOf(chart(sql).seats, thread.waitingOn.slice(5));
  return seat?.kind === "bot" && seat.actor ? seat.actor : null;
}
