/**
 * One Analytics Engine point per call, on both sides of a workspace object, so a busy minute names who made it
 * (docs/decisions/observability/call-counts.md). On 2026-11-06 one workspace object took 18,624 requests in a
 * minute against a usual 300 to 500, and nothing could say which client sent them.
 *
 * - The gateway writes `in` for every request it answers: the route as a fixed name, the client's kind and the status
 *   class, then which of the app's own calls it was (`files/read`, `files/write`; blank for any other). Never a path, a
 *   slug, an id or a token: a route this file does not name is `page` (a workspace's own path) or `other`.
 * - A workspace object writes `object` for every call it answers: the op, and who asked (`gateway`, `convex` through
 *   the door, `socket` for an upgrade, `tex` for a person's Tex), indexed by the object's own id, the one Cloudflare's
 *   Durable Object analytics name.
 *
 * - A workspace object writes `note` for every note whose text it saved: `created` for a new note, `edited` for a
 *   changed one (a save of the same bytes is not counted), and the note's id (`notes/<id>.md`, never its name or
 *   path), so the staff dashboard counts notes created and edited (tex.lc/admin, read by Tex's Worker).
 *
 * - The gateway writes `person-note` for every note a person creates or changes (`created` or `edited`),
 *   `person-read` for every note opened (`note`), and `person-tokens` for the MCP tokens an AI client of theirs sent
 *   and got back (`in`, `out`, the count in double1), each with `app` (the person in the app) or `ai` (an AI client or
 *   Tex acting for them), indexed by their account id, so the staff console's People page can say who uses Context
 *   the most (`apps/convex/.../peopleActivity.ts`). Never the note's name, path or id.
 *
 * - The gateway writes `search` for every search it answers, one point per workspace searched: the surface, which
 *   index answered, who searched (`tex`, `ai` or blank for the app), the refresh outcome and its listing counts,
 *   indexed by workspace id. Written here since 2026-12-31 instead of posting search telemetry to Convex (SUPA-93).
 *   Never the query, a path, a title, a snippet or a searcher's id.
 *
 * - The gateway writes `usage` for the product's own counters (`usageMetrics.cjs`): the counter's fixed name, the count
 *   in double1, indexed by workspace id; and `person-day` when a person was active: `wrote` (a note saved in the app)
 *   or `called` (an AI client of theirs called a tool), indexed by their usage id (`usage/person.js`), which names no
 *   account. Written here since 2027-01-02 instead of rows in Convex (SUPA-93), and read by the staff console and the
 *   Context usage run (`apps/convex/functions/lib/adminFns/usageCounts.ts`).
 *
 * - The door writes `door` for every control-plane call it lets through: the op and the caller's own fixed label
 *   (`x-door-caller`: `file:<operation>`, `tree`, `facts`, or the calling module's name), indexed by workspace.
 *   doubles = [1, the request's bytes as the caller sent them, the response's bytes as the caller got them]
 *   (double1 stays 1, so a count query still sums it), written once when the response's last byte has passed
 *   (`meterDoorResponse`): sizes only, never a body.
 *
 * Writing a point never throws and never waits: a missing binding (tests, self-hosting) writes nothing.
 */

import { appCallOf } from "../../../../packages/shared/src/appCalls.cjs";
import { CLIENT_FAMILIES, FAMILY_COUNTERS, WORKSPACE_COUNTERS } from "../../../../packages/shared/src/usageMetrics.cjs";

/** Route names, first match wins. Each is a fixed string, so nothing a client sends reaches the dataset. */
const ROUTES = [
  ["/agent/machine/run", "agent/machine/run"],
  ["/agent/machine/", "agent/machine"],
  ["/agent/", "agent"],
  ["/agent", "agent"],
  ["/internal/workspace-store", "internal/workspace-store"],
  ["/internal/", "internal"],
  ["/machines/socket", "machines/socket"],
  ["/machines/", "machines"],
  ["/messages/mac/socket", "messages/mac/socket"],
  ["/mcp", "mcp"],
  ["/collaboration", "collaboration"],
  ["/presence/tree", "presence/tree"],
  ["/presence/mail", "presence/mail"],
  ["/presence/access", "presence/access"],
  ["/presence/ticket", "presence/ticket"],
  ["/presence", "presence"],
  ["/approvals", "approvals"],
  ["/agent-activity", "agent-activity"],
  ["/gateway/", "gateway"],
  ["/oauth", "oauth"],
  ["/.well-known/", "well-known"],
  ["/note/", "note"],
  // The app's file operations and search bar (2026-11-09: a 404 on every delete hid under `other`).
  ["/files/", "files"],
  ["/app/", "app"],
];

/** The route a request's path falls under, as a fixed name. */
export function routeName(pathname) {
  if (typeof pathname !== "string") return "other";
  for (const [prefix, name] of ROUTES) {
    const matches = prefix.endsWith("/") ? pathname.startsWith(prefix) : pathname === prefix || pathname.startsWith(`${prefix}/`);
    if (matches) return name;
  }
  if (pathname.startsWith("/@")) {
    // A route addressed to a workspace (`/@name/files/trash`) counts as that route; anything else there is a page.
    const rest = pathname.indexOf("/", 2);
    const routed = rest > 0 ? routeName(pathname.slice(rest)) : "other";
    return routed === "other" || routed === "page" ? "page" : routed;
  }
  return "other";
}

/** The kind of client from its user agent, coarse on purpose: a browser, a script, or none. */
export function clientKind(userAgent) {
  if (typeof userAgent !== "string" || userAgent === "") return "none";
  const ua = userAgent.toLowerCase();
  if (ua.startsWith("mozilla/")) return "browser";
  if (ua.includes("claude-code") || ua.includes("claude code")) return "claude-code";
  if (ua.startsWith("node") || ua.includes("undici")) return "node";
  if (ua.startsWith("python")) return "python";
  if (ua.startsWith("curl")) return "curl";
  if (ua.includes("convex")) return "convex";
  return "other";
}

const statusClass = (status) => (Number.isInteger(status) && status >= 100 && status < 600 ? `${Math.floor(status / 100)}xx` : "none");

/** The gateway's point for one request it answered. */
export function countInbound(env, request, status, ms) {
  try {
    const dataset = env?.CALL_COUNTS;
    if (!dataset || typeof dataset.writeDataPoint !== "function") return;
    const { pathname } = new URL(request.url);
    const route = routeName(pathname);
    dataset.writeDataPoint({
      indexes: [route],
      blobs: ["in", route, clientKind(request.headers.get("user-agent")), statusClass(status), appCallOf(pathname) ?? ""],
      doubles: [1, Number.isFinite(ms) ? ms : 0],
    });
  } catch {
    // Counting never fails a request.
  }
}

/** Who asked a workspace object, from where the call came in. */
export function objectCaller(request, { tex = false } = {}) {
  if (tex) return "tex";
  if ((request.headers.get("Upgrade") || "").toLowerCase() === "websocket") return "socket";
  try {
    const url = new URL(request.url);
    if (url.hostname === "workspace-store.internal" && url.pathname === "/door") return "convex";
  } catch {
    return "other";
  }
  return "gateway";
}

const OP = /^[a-z][a-z0-9._-]{0,63}$/i;

/** A workspace object's point for one call it answered; `op` is kept only when it is a plain op name. */
export function countObjectCall(env, objectId, op, caller) {
  try {
    const dataset = env?.CALL_COUNTS;
    if (!dataset || typeof dataset.writeDataPoint !== "function") return;
    dataset.writeDataPoint({
      indexes: [typeof objectId === "string" ? objectId.slice(0, 96) : "unknown"],
      blobs: ["object", typeof op === "string" && OP.test(op) ? op : "other", caller],
      doubles: [1],
    });
  } catch {
    // Counting never fails a call.
  }
}

/**
 * A workspace object's point for what one call cost it, written when the call ends: `cost`, the op and who asked,
 * indexed by the object's own id. doubles = [1, wall milliseconds, SQLite rows read, SQLite rows written]. Rows are
 * every statement the object ran while the call was open (`sqlMeter.js`), so calls that overlap share theirs; the
 * sum over a minute is exact, and the op that read them is told apart by its median (2026-12-16: @supa's object read
 * 800 million rows an hour, pegged on CPU, and nothing said which op).
 */
export function countObjectCost(env, objectId, op, caller, ms, rowsRead, rowsWritten) {
  try {
    const dataset = env?.CALL_COUNTS;
    if (!dataset || typeof dataset.writeDataPoint !== "function") return;
    dataset.writeDataPoint({
      indexes: [typeof objectId === "string" ? objectId.slice(0, 96) : "unknown"],
      blobs: ["cost", typeof op === "string" && OP.test(op) ? op : "other", caller],
      doubles: [1, byteCount(ms), byteCount(rowsRead), byteCount(rowsWritten)],
    });
  } catch {
    // Counting never fails a call.
  }
}

/**
 * The statements that read most during one object call (`sqlMeter.js` `heavy`): one point each, the op that took them
 * and the statement's code shape, so a scan is named by its SQL even where it ran inside another call's await.
 */
export function countHeavyStatements(env, objectId, op, heavy) {
  try {
    const dataset = env?.CALL_COUNTS;
    if (!dataset || typeof dataset.writeDataPoint !== "function" || !Array.isArray(heavy)) return;
    for (const { shape, rows } of heavy.slice(0, 3)) {
      dataset.writeDataPoint({
        indexes: [typeof objectId === "string" ? objectId.slice(0, 96) : "unknown"],
        blobs: ["stmt", typeof op === "string" && OP.test(op) ? op : "other", typeof shape === "string" ? shape.slice(0, 160) : "unknown"],
        doubles: [1, byteCount(rows)],
      });
    }
  } catch {
    // Counting never fails a call.
  }
}

/**
 * The calls whose every lookup is named, one in this many. A bot's check-in read 20,300 rows on 2026-12-26 and no
 * statement of it reached `HEAVY_ROWS`, so half of them had no name (SUPA-476).
 */
const LOOKUPS_ONE_IN = new Map([["ws.bots.check", 10]]);
export const namesLookups = (op, random = Math.random) => LOOKUPS_ONE_IN.has(op) && random() * LOOKUPS_ONE_IN.get(op) < 1;

/**
 * One point a lookup of a call `namesLookups` picked: `lookup`, the op and the statement's code shape; doubles = [1, rows, runs].
 * Indexed as `lookup:<object id>`: Analytics Engine samples by index, and under the object's own a busy one's few lookup
 * points were dropped with its many cost points (2 left after ten minutes of check-ins, 2026-12-26).
 */
export function countLookups(env, objectId, op, lookups) {
  try {
    const dataset = env?.CALL_COUNTS;
    if (!dataset || typeof dataset.writeDataPoint !== "function" || !Array.isArray(lookups)) return;
    for (const { shape, rows, runs } of lookups) {
      dataset.writeDataPoint({
        indexes: [`lookup:${typeof objectId === "string" ? objectId.slice(0, 88) : "unknown"}`],
        blobs: ["lookup", typeof op === "string" && OP.test(op) ? op : "other", typeof shape === "string" ? shape.slice(0, 160) : "unknown"],
        doubles: [1, byteCount(rows), byteCount(runs)],
      });
    }
  } catch {
    // Counting never fails a call.
  }
}

const LABEL = /^[a-z][a-zA-Z0-9:._-]{0,47}$/;

/** A byte count as a non-negative whole number: anything else is 0, and a size past what a double holds exactly is capped. */
const byteCount = (n) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), Number.MAX_SAFE_INTEGER) : 0);

/**
 * The door's point for one control-plane call: the op and the caller's own label (`file:<operation>`, `tree`, ...),
 * with the request's and the response's bytes (Finance, 2026-11-28: which caller moves Convex's egress).
 */
export function countDoorCall(env, workspaceId, op, caller, requestBytes = 0, responseBytes = 0) {
  try {
    const dataset = env?.CALL_COUNTS;
    if (!dataset || typeof dataset.writeDataPoint !== "function") return;
    dataset.writeDataPoint({
      indexes: [typeof workspaceId === "string" ? workspaceId.slice(0, 96) : "unknown"],
      blobs: ["door", typeof op === "string" && OP.test(op) ? op : "other", typeof caller === "string" && LABEL.test(caller) ? caller : "unlabelled"],
      doubles: [1, byteCount(requestBytes), byteCount(responseBytes)],
    });
  } catch {
    // Counting never fails a call.
  }
}

/**
 * Hand `response` back with `count(bytes)` called once, with its body's size, and the body never read here or held.
 * A `Content-Length` is the size, and the response is returned as it is. With none, the body is passed through chunk
 * by chunk, unchanged and still streaming, and counted when it ends, fails or the caller cancels it. No body is 0.
 */
export function meterDoorResponse(response, count) {
  let counted = false;
  const once = (n) => {
    if (counted) return;
    counted = true;
    try {
      count(n);
    } catch {
      // Counting never fails a call.
    }
  };
  const length = response.headers.get("content-length");
  if (length !== null && /^\d{1,16}$/.test(length.trim())) {
    once(Number(length.trim()));
    return response;
  }
  if (response.body === null) {
    once(0);
    return response;
  }
  const source = response.body.getReader();
  let bytes = 0;
  const body = new ReadableStream({
    async pull(controller) {
      let part;
      try {
        part = await source.read();
      } catch (error) {
        once(bytes);
        controller.error(error);
        return;
      }
      if (part.done) {
        once(bytes);
        controller.close();
        return;
      }
      bytes += part.value?.byteLength ?? 0;
      controller.enqueue(part.value);
    },
    cancel(reason) {
      once(bytes);
      return source.cancel(reason);
    },
  });
  return new Response(body, response);
}

const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;

/** A workspace object's point for one note saved: created or edited, by the note's id alone. A non-note key is skipped. */
export function countNoteWrite(env, objectId, key, { created, changed }) {
  try {
    const dataset = env?.CALL_COUNTS;
    if (!dataset || typeof dataset.writeDataPoint !== "function") return;
    const note = typeof key === "string" ? NOTE_KEY.exec(key) : null;
    if (note === null || changed !== true) return;
    dataset.writeDataPoint({
      indexes: [typeof objectId === "string" ? objectId.slice(0, 96) : "unknown"],
      blobs: ["note", created === true ? "created" : "edited", note[1]],
      doubles: [1],
    });
  } catch {
    // Counting never fails a write.
  }
}

const ACCOUNT = /^[A-Za-z0-9_-]{1,64}$/;
const PERSON_NOTE_ACTIONS = new Map([
  ["create_note", "created"],
  ["update_note", "edited"],
]);
/** The app's own client id: a save from it is the person's own, anything else an AI client's or Tex's. */
const APP_CLIENT_ID = "context_console";

const USES = new Map([
  ["read", new Set(["note"])],
  ["tokens", new Set(["in", "out"])],
]);

/** The gateway's point for something a person used: a note read, or MCP tokens. Anything else is skipped. */
export function countPersonUse(env, actor, kind, what, n = 1) {
  try {
    const dataset = env?.CALL_COUNTS;
    if (!dataset || typeof dataset.writeDataPoint !== "function") return;
    const userId = actor?.userId;
    if (!USES.get(kind)?.has(what) || typeof userId !== "string" || !ACCOUNT.test(userId)) return;
    if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) return;
    dataset.writeDataPoint({
      indexes: [userId],
      blobs: [`person-${kind}`, what, actor.clientId === APP_CLIENT_ID ? "app" : "ai"],
      doubles: [Math.round(n)],
    });
  } catch {
    // Counting never fails a call.
  }
}

const SEARCH_ANSWERED_BY = new Set(["fast", "index", "scan", "none", "failed"]);
const SEARCH_REFRESH = new Set(["none", "listed", "rechecked", "found", "failed"]);
const SEARCH_WORKSPACE = /^[a-zA-Z0-9_-]{1,128}$/;
const nonNegativeInt = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);

/**
 * The gateway's point for one search's time, written by the Worker instead of posting search telemetry to Convex
 * (SUPA-93, 2026-12-31). indexes = [workspace id]; blobs = ["search", surface, answeredBy, who, refresh]; doubles =
 * [1, milliseconds, found, touched, removed, pending, truncated, pages, objects]. `who` is "tex" or "ai" on an AI
 * surface and blank on the app's own; `refresh` is blank unless an index search refreshed. Never the query, a path,
 * a title, a snippet or a searcher's id. Missing binding or malformed fields write nothing.
 */
export function countSearchTiming(env, timing) {
  try {
    if (env?.DISABLE_GATEWAY_COUNTERS === "1") return;
    const dataset = env?.CALL_COUNTS;
    if (!dataset || typeof dataset.writeDataPoint !== "function") return;
    const workspaceId = timing?.workspaceId;
    const answeredBy = timing?.answeredBy;
    if (typeof workspaceId !== "string" || !SEARCH_WORKSPACE.test(workspaceId)) return;
    if (typeof answeredBy !== "string" || !SEARCH_ANSWERED_BY.has(answeredBy)) return;
    if (typeof timing.found !== "boolean" || typeof timing.ms !== "number" || !Number.isFinite(timing.ms) || timing.ms < 0) return;
    const surface = timing.surface === "app" ? "app" : "ai";
    const who = surface === "ai" && (timing.who === "tex" || timing.who === "ai") ? timing.who : "";
    const refresh = typeof timing.refresh === "string" && SEARCH_REFRESH.has(timing.refresh) ? timing.refresh : "";
    const work = timing.refreshWork && typeof timing.refreshWork === "object" ? timing.refreshWork : {};
    dataset.writeDataPoint({
      indexes: [workspaceId],
      blobs: ["search", surface, answeredBy, who, refresh],
      doubles: [
        1,
        Math.round(timing.ms),
        timing.found ? 1 : 0,
        nonNegativeInt(work.touched),
        nonNegativeInt(work.removed),
        nonNegativeInt(work.pending),
        work.truncated === true ? 1 : 0,
        nonNegativeInt(work.pages),
        nonNegativeInt(work.objects),
      ],
    });
  } catch {
    // A timing never fails a search.
  }
}

/** The gateway's point for one note a person created or changed, by their account id; any other action is skipped. */
export function countPersonNote(env, actor, action) {
  try {
    const dataset = env?.CALL_COUNTS;
    if (!dataset || typeof dataset.writeDataPoint !== "function") return;
    const what = PERSON_NOTE_ACTIONS.get(action);
    const userId = actor?.userId;
    if (what === undefined || typeof userId !== "string" || !ACCOUNT.test(userId)) return;
    dataset.writeDataPoint({
      indexes: [userId],
      blobs: ["person-note", what, actor.clientId === APP_CLIENT_ID ? "app" : "ai"],
      doubles: [1],
    });
  } catch {
    // Counting never fails a write.
  }
}

const USAGE_COUNTERS = new Set([...WORKSPACE_COUNTERS, ...FAMILY_COUNTERS.flatMap((name) => CLIENT_FAMILIES.map((family) => `${name}.${family}`))]);

/** The gateway's point for one of the product's counters in a workspace. A name off the list, or no count, is skipped. */
export function countUsage(env, workspaceId, metric, n = 1) {
  try {
    const dataset = env?.CALL_COUNTS;
    if (!dataset || typeof dataset.writeDataPoint !== "function") return;
    if (typeof workspaceId !== "string" || !SEARCH_WORKSPACE.test(workspaceId) || !USAGE_COUNTERS.has(metric)) return;
    if (!Number.isFinite(n) || n < 1) return;
    dataset.writeDataPoint({ indexes: [workspaceId], blobs: ["usage", metric], doubles: [Math.floor(n)] });
  } catch {
    // Counting never fails a call.
  }
}

const PERSON_DAY_KINDS = new Set(["wrote", "called"]);
const USAGE_PERSON = /^[0-9a-f]{16}$/;

/** The gateway's point that a person was active today, by their usage id alone. */
export function countPersonDay(env, person, kind) {
  try {
    const dataset = env?.CALL_COUNTS;
    if (!dataset || typeof dataset.writeDataPoint !== "function") return;
    if (typeof person !== "string" || !USAGE_PERSON.test(person) || !PERSON_DAY_KINDS.has(kind)) return;
    dataset.writeDataPoint({ indexes: [person], blobs: ["person-day", kind], doubles: [1] });
  } catch {
    // Counting never fails a call.
  }
}
