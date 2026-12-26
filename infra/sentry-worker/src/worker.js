/**
 * Signed Sentry webhook, or signed PostHog error alert -> one short Markdown
 * note in Context.
 *
 * This adapter holds a Context grant for a dedicated test identity. The
 * signature authorizes one fixed transformation; neither the request body nor
 * its URL can choose a context or folder. Raw events and stack traces are never
 * stored here.
 */

import frames from "../../../packages/shared/src/stackFrames.cjs";

export const MAX_BODY_BYTES = 256_000;
const ISSUE_ID_PATTERN = /^\d{1,32}$/;
const EVENT_ID_PATTERN = /^[a-f0-9]{32}$/i;
const ENVIRONMENTS = new Set(["development", "preview", "staging", "production"]);
const POSTHOG_ISSUE_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const POSTHOG_ALERTS = new Set(["$error_tracking_issue_created", "$error_tracking_issue_reopened"]);
const LEVELS = new Set(["debug", "info", "warning", "error", "fatal"]);

export default {
  async fetch(request, env, ctx) {
    try {
      const response = await route(request, env);
      logOutcome(request, response);
      return response;
    } catch (error) {
      console.error("sentry_inbox_failed", error instanceof InboxFailure ? error.message : error instanceof Error ? error.name : "unknown");
      // Report where in our own source it was thrown, and nothing it said:
      // messages and request details may contain private Context data. Leave the existing response
      // and Sentry webhook in place during the migration's dual run.
      if (ctx?.waitUntil) ctx.waitUntil(captureFailure(env, "incident-inbox", error));
      return json({ error: "unavailable" }, 503);
    }
  },
};

/** A delivery Context would not take. Its message is one of our own fixed words, so it may be logged. */
class InboxFailure extends Error {}

/** One line for each delivery to a webhook: which door and how it was answered, never what it carried. */
function logOutcome(request, response) {
  const door = new URL(request.url).pathname;
  if (request.method !== "POST" || (door !== "/sentry" && door !== "/posthog")) return;
  const outcome = OUTCOMES.get(response) ?? "refused";
  console.log(JSON.stringify({ event: "incident_inbox", door: door.slice(1), status: response.status, outcome }));
}
const OUTCOMES = new WeakMap();
function answered(outcome, response) {
  OUTCOMES.set(response, outcome);
  return response;
}

async function captureFailure(env, source, error) {
  if (env.POSTHOG_ERRORS_ENABLED === "false" || !/^phc_[A-Za-z0-9]+$/.test(env.POSTHOG_PROJECT_TOKEN || "")) return;
  try {
    await fetch("https://us.i.posthog.com/capture/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: env.POSTHOG_PROJECT_TOKEN,
        event: "$exception",
        distinct_id: "context-incident-inbox",
        properties: { $exception_list: [frames.safeException("Error", error, env.ERROR_SOURCE_MAP)], $exception_source: source },
      }),
      signal: AbortSignal.timeout(3_000),
    });
  } catch {
    // Telemetry must never interfere with webhook retries.
  }
}

/**
 * A single Durable Object owns the rotating OAuth grant. Context rotates a
 * refresh token every time it is used, so two concurrent refreshes with the
 * same token would correctly revoke the grant as a replay. Keeping refreshes
 * behind this one serialized broker prevents that race and makes the
 * integration durable beyond the one-hour access-token lifetime.
 */
export class ContextTokenBroker {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.refreshing = null;
  }

  async fetch(request) {
    if (new URL(request.url).pathname !== "/token") return json({ error: "not_found" }, 404);
    try {
      const token = await this.accessToken();
      return json({ accessToken: token });
    } catch (error) {
      console.error("context_token_refresh_failed", error instanceof Error ? error.name : "unknown");
      if (this.state.waitUntil) this.state.waitUntil(captureFailure(this.env, "incident-token-broker", error));
      return json({ error: "unavailable" }, 503);
    }
  }

  async accessToken() {
    const stored = await this.state.storage.get("oauth");
    if (stored?.accessToken && stored.expiresAt > Date.now() + 60_000) return stored.accessToken;
    if (!this.refreshing) this.refreshing = this.refresh(stored).finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  async refresh(stored) {
    const refreshToken = stored?.refreshToken || this.env.CONTEXT_MCP_REFRESH_TOKEN;
    const endpoint = new URL("/oauth/token", this.env.CONTEXT_MCP_ENDPOINT).toString();
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: this.env.CONTEXT_MCP_CLIENT_ID,
      resource: this.env.CONTEXT_MCP_ENDPOINT,
    });
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    if (!response.ok) throw new Error("ContextTokenRefreshRejected");
    const result = await response.json();
    if (!field(result?.access_token) || !field(result?.refresh_token)) throw new Error("ContextTokenRefreshMalformed");
    const next = {
      accessToken: result.access_token,
      refreshToken: result.refresh_token,
      expiresAt: Date.now() + Math.max(60, Number(result.expires_in) || 3600) * 1000,
    };
    await this.state.storage.put("oauth", next);
    return next.accessToken;
  }
}

async function route(request, env) {
  const url = new URL(request.url);
  const source = url.pathname === "/sentry" ? SENTRY : url.pathname === "/posthog" ? POSTHOG : null;
  if (!source) return json({ error: "not_found" }, 404);
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (!configured(env, source.settings)) return json({ error: "not_found" }, 404);

  const declaredLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return json({ error: "too_large" }, 413);
  }
  const rawBody = await readBodyUpTo(request, MAX_BODY_BYTES);
  if (rawBody === null) return json({ error: "too_large" }, 413);
  if (!(await signatureIsValid(
    rawBody,
    source.signature(request),
    env[source.secret]
  ))) {
    return json({ error: "unauthorized" }, 401);
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  const incident = source.read(payload, request, env);
  if (!incident) return answered("ignored", json({ accepted: true, ignored: true }, 202));

  const path = incidentPath(env.SENTRY_INCIDENT_PREFIX, incident.shortId);
  const content = source.render(incident);
  const refused = await saveNote(env, incident, { path, content });
  if (refused === null) return answered("filed", json({ accepted: true }, 202));
  // Only a conflict that names the version there proves the note is there.
  if (refused.code !== "CONFLICT" || !refused.etag) throw new InboxFailure(`context_write_refused_${refused.code}`);
  // The note is already there. A second delivery of the same alert has nothing to add, and failing it only had the
  // sender try again (SUPA-256). An issue that came back does: the same save, over the version Context just named.
  if (!incident.reopened) return answered("already_filed", json({ accepted: true }, 202));
  const again = await saveNote(env, incident, { path, content, expected_etag: refused.etag });
  if (again !== null) throw new InboxFailure(`context_write_refused_${again.code}`);
  return answered("filed", json({ accepted: true }, 202));
}

/** Save the note. Null once saved; a refusal as Context's own fixed code, with the version it named. Else throws. */
async function saveNote(env, incident, note) {
  const accessToken = await contextAccessToken(env);
  const response = await fetch(env.CONTEXT_MCP_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: incident.eventId || incident.issueId,
      method: "tools/call",
      params: {
        name: "write_note",
        arguments: {
          ...note,
          visibility: "team",
          // The destination was explicitly approved as a shared incident inbox.
          confirm_team_publish: true,
        },
      },
    }),
  });
  // Thrown, not returned: a 503 answered in silence loses the note and tells nobody (SUPA-256).
  if (!response.ok) throw new InboxFailure(`context_http_${response.status}`);
  let result;
  try {
    result = await response.json();
  } catch {
    throw new InboxFailure("context_answer_unreadable");
  }
  if (result?.error) throw new InboxFailure("context_rpc_error");
  return result?.result?.isError ? refusal(result.result.content) : null;
}

/**
 * Why Context refused: the code on its `outcome:` line (`apps/mcp/src/mcp/outcome.js`), which is one of its fixed
 * words, never the prose beside it, which can hold the note. Only the version is read out of that.
 */
function refusal(content) {
  const texts = (Array.isArray(content) ? content : []).map((block) => field(block?.text));
  const outcome = texts.findLast((text) => text.startsWith("outcome: "));
  const code = /"error":"([A-Z_]{1,40})"/.exec(outcome ?? "")?.[1] ?? "UNKNOWN";
  return { code, etag: /^conflict: [^\n]*\(current etag ([^\s)]{1,200})\)/.exec(texts[0] ?? "")?.[1] };
}

async function readBodyUpTo(request, maximum) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maximum) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

const SHARED_SETTINGS = ["CONTEXT_MCP_REFRESH_TOKEN", "CONTEXT_MCP_CLIENT_ID", "CONTEXT_MCP_ENDPOINT", "SENTRY_INCIDENT_PREFIX"];

/** The two senders. Each is off until its own settings are there, and neither can use the other's secret. */
const SENTRY = {
  secret: "SENTRY_WEBHOOK_CLIENT_SECRET",
  settings: ["SENTRY_WEBHOOK_CLIENT_SECRET", "SENTRY_PROJECT_SLUG"],
  signature: (request) => request.headers.get("Sentry-Hook-Signature"),
  read(payload, request, env) {
    const incident = parseIncident(payload, (request.headers.get("Sentry-Hook-Resource") || "").toLowerCase());
    return incident && incident.project === env.SENTRY_PROJECT_SLUG.trim().toLowerCase() ? incident : null;
  },
  render: (incident) => renderIncident(incident),
};
const POSTHOG = {
  secret: "POSTHOG_WEBHOOK_SECRET",
  settings: ["POSTHOG_WEBHOOK_SECRET"],
  // PostHog's "HMAC-SHA256 of the body" format: `X-Hub-Signature-256: sha256=<hex>`.
  signature: (request) => /^sha256=([a-f0-9]{64})$/i.exec(request.headers.get("X-Hub-Signature-256") || "")?.[1] ?? null,
  read: (payload, _request, env) => parsePostHogIncident(payload, env),
  render: (incident) => renderPostHogIncident(incident),
};

function configured(env, settings) {
  return [...SHARED_SETTINGS, ...settings]
    .every((name) => typeof env?.[name] === "string" && env[name].trim()) && env?.CONTEXT_TOKEN_BROKER;
}

async function contextAccessToken(env) {
  // A new OAuth client gets a fresh broker identity, so replacing a revoked
  // grant never reuses the previous client's persisted rotating token.
  const id = env.CONTEXT_TOKEN_BROKER.idFromName(env.CONTEXT_MCP_CLIENT_ID);
  // Placed in eastern North America like every object of ours (decided by the owner, 2026-11-01).
  const response = await env.CONTEXT_TOKEN_BROKER.get(id, { locationHint: "enam" }).fetch("https://context-token.internal/token");
  if (!response.ok) throw new Error("ContextTokenUnavailable");
  const result = await response.json();
  if (!field(result?.accessToken)) throw new Error("ContextTokenMalformed");
  return result.accessToken;
}

async function signatureIsValid(rawBody, signature, secret) {
  if (typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
  const expected = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return timingSafeEqual(signature.toLowerCase(), expected);
}

function parseIncident(payload, resource) {
  if (!object(payload)) return null;
  const data = object(payload.data);
  const source = resource === "error" ? object(data?.error)
    : resource === "issue" ? object(data?.issue)
    : resource === "event_alert" ? object(data?.event)
    : object(payload.event);
  if (!source) return null;
  const issueId = field(source.issue_id ?? source.issueId ?? source.groupID ?? source.id);
  if (!ISSUE_ID_PATTERN.test(issueId)) return null;
  const project = field(object(source.project)?.slug ?? object(data?.project)?.slug ?? payload.project_slug ?? payload.project_name).toLowerCase();
  const shortCandidate = field(source.short_id ?? source.shortId ?? source.issue_short_id);
  const shortId = safeShortId(shortCandidate, project, issueId);
  const eventCandidate = field(source.event_id ?? source.eventID);
  return {
    issueId,
    eventId: EVENT_ID_PATTERN.test(eventCandidate) ? eventCandidate.toLowerCase() : "",
    shortId,
    project,
    environment: allowedValue(tagValue(source.tags, "environment"), ENVIRONMENTS),
    level: allowedValue(source.level, LEVELS) || "error",
    webUrl: issueUrl(source.web_url ?? source.webUrl ?? payload.url, issueId),
  };
}

/**
 * The alert body set in PostHog (README): `event`, `issue_id`, `environment`
 * and `severity`. Its name, description and exception are never read, so a
 * destination left on PostHog's fuller default body copies nothing more.
 */
function parsePostHogIncident(payload, env) {
  if (!object(payload) || !POSTHOG_ALERTS.has(field(payload.event))) return null;
  const issueId = field(payload.issue_id).toLowerCase();
  if (!POSTHOG_ISSUE_PATTERN.test(issueId)) return null;
  const environment = field(payload.environment).toLowerCase();
  // CI's own source-map check sends made-up errors as `ci-check`; no other name is one of ours.
  if (environment && environment !== "null" && !ENVIRONMENTS.has(environment)) return null;
  const project = field(env.POSTHOG_PROJECT_ID);
  return {
    issueId,
    eventId: "",
    shortId: `posthog-${issueId}`,
    environment: allowedValue(environment, ENVIRONMENTS),
    level: allowedValue(payload.severity, LEVELS) || "error",
    reopened: field(payload.event) === "$error_tracking_issue_reopened",
    webUrl: /^\d{1,12}$/.test(project) ? `https://us.posthog.com/project/${project}/error_tracking/${issueId}` : "",
  };
}

function renderPostHogIncident(incident, now = new Date()) {
  const lines = [
    "---",
    `updated: ${now.toISOString().slice(0, 10)}`,
    "source: posthog",
    "status: open",
    "visibility: team",
    `posthog-issue-id: ${JSON.stringify(incident.issueId)}`,
    `severity: ${JSON.stringify(incident.level)}`,
  ];
  if (incident.environment) lines.push(`environment: ${JSON.stringify(incident.environment)}`);
  lines.push("---", "", `# PostHog issue ${incident.issueId.slice(0, 8)}`, "",
    `**What is happening:** PostHog reported ${incident.reopened ? "an error that had been resolved" : "a new error"}.`);
  if (incident.webUrl) lines.push("", `PostHog: <${incident.webUrl}>`);
  return `${lines.join("\n")}\n`;
}

function renderIncident(incident, now = new Date()) {
  const lines = [
    "---",
    `updated: ${now.toISOString().slice(0, 10)}`,
    "source: sentry",
    "status: open",
    "visibility: team",
    `sentry-issue-id: ${JSON.stringify(incident.issueId)}`,
    `severity: ${JSON.stringify(incident.level)}`,
  ];
  if (incident.environment) lines.push(`environment: ${JSON.stringify(incident.environment)}`);
  lines.push("---", "", `# ${incident.shortId}: Sentry issue`, "", "**What is happening:** Sentry reported a new error.");
  if (incident.webUrl) lines.push("", `Sentry: <${incident.webUrl}>`);
  return `${lines.join("\n")}\n`;
}

function incidentPath(prefix, shortId) {
  const cleanPrefix = prefix.trim().replace(/^\/+|\/+$/g, "");
  const slug = shortId.toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
  return `${cleanPrefix}/${slug}.md`;
}

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}
function field(value) {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}
function tagValue(tags, wanted) {
  if (!Array.isArray(tags)) return "";
  return field(object(tags.find((tag) => object(tag)?.key === wanted))?.value);
}
function allowedValue(value, allowed) {
  const candidate = field(value).toLowerCase();
  return allowed.has(candidate) ? candidate : "";
}
function safeShortId(value, project, issueId) {
  const prefix = project.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const candidate = field(value);
  return prefix && candidate.startsWith(`${prefix}-`)
    // Sentry counts short ids in base 32 (CONTEXT-MOBILE-4K), uppercase.
    && /^[0-9A-Z]{1,20}$/.test(candidate.slice(prefix.length + 1))
    ? candidate
    : `SENTRY-${issueId}`;
}
/**
 * The link to the issue, rebuilt rather than trusted. Only the payload's host
 * is used, and only once it is a Sentry host; the path is always the issue's
 * own page, because a path on a real Sentry host can still carry words the
 * payload chose (a discover search puts its terms there).
 */
function issueUrl(value, issueId) {
  try {
    const url = new URL(field(value));
    if (url.protocol !== "https:" || !/(^|\.)sentry\.io$/i.test(url.hostname)) return "";
    return `${url.origin}/issues/${issueId}/`;
  } catch { return ""; }
}
function timingSafeEqual(a, b) {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index];
  return difference === 0;
}
function json(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
