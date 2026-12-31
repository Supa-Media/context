/** When a finalized meeting ended and how long it recorded, from what the client says. */

import { fold, foldLog } from "./sessions.js";

/** The client's log, then its own end time, and the gateway's clock only when it gave neither. */
export function foldEnd(session, body) {
  let next = foldLog(session, body.events);
  if (next.state !== "finalizing") {
    const at = typeof body.endedAt === "string" ? body.endedAt : new Date().toISOString();
    next = fold(next, { type: "end", at });
  }
  return withRecordedMs(next, body);
}

/**
 * How long the client recorded, for a client that sends no `start` or `pause`.
 *
 * The app hands over the meeting rather than its event log, so this session has
 * no span to close and every such note said "0s". A span the log did record is
 * the better answer and stays. Never longer than the meeting itself.
 */
function withRecordedMs(session, body) {
  const claimed = body.recordedMs;
  if (session.recordedMs > 0 || typeof claimed !== "number" || !Number.isFinite(claimed) || claimed <= 0) return session;
  const span = Date.parse(session.endedAt ?? "") - Date.parse(session.startedAt);
  if (!Number.isFinite(span) || span <= 0) return session;
  return { ...session, recordedMs: Math.round(Math.min(claimed, span)) };
}
