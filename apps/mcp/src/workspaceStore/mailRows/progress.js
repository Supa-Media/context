/**
 * Whether whoever a thread waits on has said something since they were last asked, and not answered yet (Dev,
 * 2026-12-24, on a thread that said "Waiting on" under the bot's own reply): their newest `ack` is after the newest
 * message of any other kind. The thread still waits on them (`mailThreads.cjs`), so nothing owed is dropped; the page
 * only says it another way. Asked again, it waits as before.
 */
import { MAIL_ROW_TABLES as T } from "./schema.js";
import { all } from "./walk.js";

/** One side by any of its names: a bot signs with its own, and is asked by the position it holds. */
function isSame(reader, a, b) {
  const [one, other] = [reader.idOf(a), reader.idOf(b)];
  if (one === null || other === null) return false;
  if (one === other) return true;
  const seat = reader.seatFor(one);
  return seat !== null && seat.id === reader.seatFor(other)?.id;
}

/** `{ progress: true }` where `waitingOn` has only sent a progress update since the last message in `thread`, else `{}`. */
export function progressOf(ctx, thread, waitingOn) {
  if (typeof waitingOn !== "string" || ctx.reader.isMe(waitingOn)) return {};
  const acks = all(
    ctx.sql.exec(
      `SELECT DISTINCT sender FROM ${T.messages} WHERE thread = ? AND kind = 'ack' AND seq > COALESCE((SELECT seq FROM ${T.messages} WHERE thread = ? AND kind NOT IN ('ack', 'close', 'topic') ORDER BY seq DESC LIMIT 1), 0)`,
      thread, thread,
    ),
  );
  return acks.some(({ sender }) => isSame(ctx.reader, sender, waitingOn)) ? { progress: true } : {};
}
