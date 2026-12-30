/**
 * `POST /app/timings`: how long the app made people wait, measured in the app and written to Analytics Engine
 * (docs/decisions/observability/app-timings.md). The app sends them only while the person has Crash reports on.
 *
 *  - Body: `{ platform, timings: [{ kind, name, end, ms, gap? }] }`, at most `MAX_TIMINGS`.
 *  - One point each in the call counts' dataset: blobs = ["app", kind, name, end, platform], doubles = [1, ms, gap],
 *    indexed by kind and name. Nothing says who or which workspace: the session only proves the app sent it.
 *
 * Every name is checked again here, by the shared list or by its shape, and one that fails is dropped.
 */

import { APP_CALLS } from "../../../../packages/shared/src/appCalls.cjs";
import { json } from "../http/responses.js";

export const APP_TIMINGS_PATH = "/app/timings";
export const MAX_TIMINGS = 100;
const MAX_BODY = 32_768;
const MAX_MS = 600_000;

/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";

const PLATFORMS = new Set(["web", "web-phone", "desktop", "ios", "android"]);
const ENDS = new Set(["ok", "failed", "stopped", "left"]);
const CALLS = new Set(APP_CALLS);
/** A page's route with every value already a placeholder, a loading state's own name, a Convex function's own name. */
const NAMES = {
  open: (name) => /^\/[a-z0-9:/_-]{0,95}$/.test(name),
  launch: (name) => /^\/[a-z0-9:/_-]{0,95}$/.test(name),
  wait: (name) => /^[a-z][a-z-]{0,47}$/.test(name),
  call: (name) => CALLS.has(name),
  convex: (name) => /^[A-Za-z0-9_/]{1,80}:[A-Za-z0-9_]{1,60}$/.test(name),
};

const milliseconds = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_MS;

/** One timing as its point, or null for anything it should not be. */
export function timingPoint(timing, platform) {
  if (timing === null || typeof timing !== "object") return null;
  const { kind, name, end, ms, gap = 0 } = timing;
  if (typeof kind !== "string" || !Object.hasOwn(NAMES, kind) || typeof name !== "string" || !NAMES[kind](name)) return null;
  if (!ENDS.has(end) || !milliseconds(ms) || !milliseconds(gap)) return null;
  return { indexes: [`${kind} ${name}`.slice(0, 96)], blobs: ["app", kind, name, end, platform], doubles: [1, Math.round(ms), Math.round(gap)] };
}

export async function handleAppTimings(request, env, session) {
  if (session.actorClientId !== CONSOLE_CLIENT_ID) return json({ error: "forbidden" }, 403);
  const text = await request.text();
  if (text.length > MAX_BODY) return json({ error: "too_large" }, 413);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: "invalid_request" }, 400);
  }
  if (!PLATFORMS.has(body?.platform) || !Array.isArray(body.timings) || body.timings.length > MAX_TIMINGS) return json({ error: "invalid_request" }, 400);
  const points = body.timings.map((timing) => timingPoint(timing, body.platform)).filter((point) => point !== null);
  try {
    if (typeof env?.CALL_COUNTS?.writeDataPoint === "function") for (const point of points) {
      // The receiving gateway release, never a value from the client.
      const version = env.CF_VERSION_METADATA?.id;
      if (typeof version === "string" && /^[a-f0-9-]{36}$/.test(version)) point.blobs.push(version);
      env.CALL_COUNTS.writeDataPoint(point);
    }
  } catch {
    // Logging a timing never fails anything.
  }
  return json({ kept: points.length });
}
