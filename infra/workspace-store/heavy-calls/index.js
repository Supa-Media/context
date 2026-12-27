/**
 * One log line for each call to a workspace object that computed for a second or more
 * (docs/decisions/observability/call-counts.md, "Which calls compute for a second or more").
 *
 * An object does one thing at a time, so one heavy call holds up every other, and those that queue too long are
 * refused. The object cannot time itself: its clock stands still while it computes, and a timer is shown the time it
 * was due. So Cloudflare hands this Worker a record of each call the object finished (a Tail Worker, named in the
 * object's own Worker config by scripts/workspace-store-worker.mjs), with the computing time Cloudflare measured.
 *
 * A record also carries the call's headers, URL, every line it logged and any error's words. This reads the event's
 * type, its outcome, its computing time, when it started, the object's opaque id and the operation. Nothing else of it
 * is read, kept or sent on. The operation is the URL's path (`/ws.rows.lookup`), or, for a call from Convex, the name
 * `apps/mcp/src/workspaceStore/door.js` puts after `/door`.
 */

/** A call that computed at least this long is logged. */
export const HEAVY_MS = 1_000;

const NAME = /^[a-z][a-z0-9._-]{0,63}$/i;
/** A plain name as it is; anything else, a missing one too, is `other`. */
const plain = (value) => (typeof value === "string" && NAME.test(value) ? value : "other");
/** Cloudflare's own id for an object: a hash that names no workspace. */
const OBJECT = /^[0-9a-f]{64}$/;

/** What a record is of: `fetch`, `alarm`, `socket` (a message or a close) or `other`, by the shape of its event. */
function typeOf(event) {
  if (event === null || typeof event !== "object") return "other";
  if ("request" in event) return "fetch";
  if ("getWebSocketEvent" in event) return "socket";
  if ("scheduledTime" in event && !("cron" in event)) return "alarm";
  return "other";
}

/** The operation a fetch names, kept only when it is a plain name; an alarm or a socket names none. */
function opOf(event) {
  try {
    const { pathname, searchParams } = new URL(event.request.url);
    return plain(pathname === "/door" ? searchParams.get("op") : pathname.slice(1));
  } catch {
    return "other";
  }
}

/** The line for one record, or null when it computed for less. */
export function heavyLine(record) {
  const cpuMs = record?.cpuTime;
  if (!(cpuMs >= HEAVY_MS)) return null;
  const type = typeOf(record.event);
  return {
    event: "workspace_call_heavy",
    type,
    ...(type === "fetch" ? { op: opOf(record.event) } : {}),
    outcome: plain(record.outcome),
    cpuMs: Math.round(cpuMs),
    startedAt: Number.isFinite(record.eventTimestamp) ? new Date(record.eventTimestamp).toISOString() : null,
    object: OBJECT.test(record.durableObjectId) ? record.durableObjectId : null,
  };
}

export default {
  tail(records) {
    for (const record of records) {
      const line = heavyLine(record);
      if (line !== null) console.log(JSON.stringify(line));
    }
  },
};
