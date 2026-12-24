/**
 * An unhandled gateway error, told to PostHog Error Tracking (SUPA-256).
 *
 * Only the error's class, which door caught it and where in our own source it was thrown leave (function, line and
 * column, `packages/shared/src/stackFrames.cjs`): never its message, request, path or workspace, any of which can hold
 * note text or a storage key. The class is the same fixed identifier the gateway already logs (`index.js`), and one
 * that is not a plain name is sent as `Error`.
 *
 * On wherever `POSTHOG_PROJECT_TOKEN` is set (the deploy sets it; a self-hosted gateway has none), and stopped by
 * `POSTHOG_ERRORS_ENABLED=false`. An outage throws the same error for every request, so one isolate sends each
 * class and door at most once a minute: the issue still shows, and a bad hour cannot spend the month's free events.
 */
import frames from "../../../../packages/shared/src/stackFrames.cjs";

const CAPTURE_URL = "https://us.i.posthog.com/capture/";
const REPEAT_MS = 60_000;
const MAX_KINDS = 100;
const lastSent = new Map();

function className(error) {
  try {
    if (error instanceof Error && typeof error.name === "string" && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(error.name)) return error.name;
  } catch {
    // A getter that throws: the fixed name below.
  }
  return "Error";
}

async function send(token, type, source, exception) {
  try {
    await fetch(CAPTURE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: token,
        event: "$exception",
        distinct_id: "context-gateway",
        properties: {
          $exception_list: [exception],
          $exception_fingerprint: `gateway:${source}:${type}`,
          $exception_source: source,
          $process_person_profile: false,
        },
      }),
      signal: AbortSignal.timeout(3_000),
    });
  } catch {
    // Telemetry never changes the answer.
  }
}

/** Never throws and never delays the response: the send is handed to `ctx.waitUntil`. */
export function captureGatewayError(env, ctx, source, error, now = Date.now()) {
  try {
    const token = env?.POSTHOG_PROJECT_TOKEN;
    if (env?.POSTHOG_ERRORS_ENABLED === "false" || typeof token !== "string" || !/^phc_[A-Za-z0-9]+$/.test(token)) return;
    if (typeof ctx?.waitUntil !== "function") return;
    const type = className(error);
    const kind = `${source}:${type}`;
    if (now - (lastSent.get(kind) ?? -Infinity) < REPEAT_MS) return;
    if (lastSent.size >= MAX_KINDS) lastSent.clear();
    lastSent.set(kind, now);
    ctx.waitUntil(send(token, type, source, frames.safeException(type, error, env.ERROR_SOURCE_MAP)));
  } catch {
    // As above.
  }
}
