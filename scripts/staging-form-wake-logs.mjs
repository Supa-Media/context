/**
 * Reading back what staging's Workers logged for one form-wake e2e run
 * (scripts/staging-form-wake-live.mjs), and judging it on meaning.
 *
 * The keep-list is copied from Supa-Media/tex `.github/workflows/agent-logs.yml`
 * (its `code`/`show` rule and the Observability query), narrowed to the four
 * keys a form wake logs: `event`, `outcome`, `rows`, `batched`, plus `reason`
 * and `why` as codes. A value is printed only when it is a number under a
 * numeric key or *looks like* a code the Worker chose; anything else is
 * `other`, never a stripped remnant, because the Actions page of this public
 * repository is readable by anyone. No other key is ever kept: a line's path,
 * workspace, id or row value cannot reach the run page from here.
 */

/** The keys kept from a log line; any other key is dropped unread. */
export const KEEP = Object.freeze(["event", "outcome", "rows", "batched", "reason", "why"]);
const NUMERIC = new Set(["rows"]);

/** A value that looks like a code the Worker chose, else "other" (Tex's `scripts/log-codes.mjs` rule). */
export function code(value) {
  const text = String(value);
  return /^[a-z][a-z0-9_:-]{0,39}$/i.test(text) && !/\d{7}/.test(text) ? text : "other";
}

/** A kept key's value as it may be printed. */
export function show(key, value) {
  return NUMERIC.has(key) && /^\d{1,9}$/.test(String(value)) ? String(value) : code(value);
}

/** The kept keys of one log line's JSON, or null when the line carries no `event`. */
export function pickLine(source) {
  if (source === null || typeof source !== "object" || typeof source.event !== "string") return null;
  const picked = {};
  for (const key of KEEP) if (source[key] !== undefined) picked[key] = show(key, source[key]);
  return picked;
}

/** One kept line as the run page prints it. */
export const describe = (picked) => KEEP.filter((key) => picked[key] !== undefined).map((key) => `${key}=${picked[key]}`).join(" ");

/** The JSON a Workers Observability event carries, or null (the same fallbacks as Tex's agent-logs.yml). */
function sourceOf(event) {
  let source = event?.source;
  if (typeof source === "string") {
    try {
      source = JSON.parse(source);
    } catch {
      source = null;
    }
  }
  if ((source === null || typeof source !== "object") && typeof event?.$metadata?.message === "string") {
    try {
      source = JSON.parse(event.$metadata.message);
    } catch {
      source = null;
    }
  }
  return source && typeof source === "object" ? source : null;
}

/** The only services this run reads: staging's gateway and staging's texting Worker. */
export const SERVICES = Object.freeze(["context-mcp-staging", "context-agent-staging"]);

/**
 * Every event `service` logged in `[from, to]`, reduced to kept lines.
 * `{ total, lines: [{ at, picked }] }`; `total` counts every event, kept or not, so an empty
 * Observability is told apart from a quiet one. Throws on a refused query, naming only its status.
 */
export async function readService({ service, from, to, accountId, token, fetchImpl = fetch }) {
  if (!SERVICES.includes(service)) throw new Error("only staging's gateway and texting Worker are read");
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/observability/telemetry/query`;
  const lines = [];
  let total = 0;
  let offset;
  for (let page = 0; page < 10; page += 1) {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        queryId: "form-wake-live",
        timeframe: { from, to },
        view: "events",
        limit: 500,
        ...(offset ? { offset } : {}),
        parameters: { filters: [{ key: "$metadata.service", operation: "eq", type: "string", value: service }] },
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.success === false) throw new Error(`Observability refused the query (${response.status})`);
    const events = data.result?.events?.events ?? [];
    total += events.length;
    for (const event of events) {
      const picked = pickLine(sourceOf(event));
      if (picked) lines.push({ at: Number(event.timestamp) || 0, picked });
    }
    if (events.length < 500) break;
    offset = events.at(-1)?.$metadata?.id;
    if (!offset) break;
  }
  lines.sort((a, b) => a.at - b.at);
  return { total, lines };
}

/**
 * The verdict on one run, on meaning. `gateway` and `agent` are `readService` results over the run's window;
 * `submittedAt` is when the one answer was submitted. Returns `{ ok, wake, received, failures }`.
 *
 * a) the gateway logged exactly one `form_rows_wake`, `outcome=sent`, `rows=1`, at least 2 minutes after the submit
 *    (the flush window); b) the texting Worker logged `form_rows_in outcome=queued`; c) nothing else woke: the sheet no
 *    form names logged no `form_rows_wake` at all, so a second line of any outcome fails.
 */
export function judge({ gateway, agent, submittedAt, windowMs = 120_000 }) {
  const failures = [];
  const wakes = gateway.lines.filter((line) => line.picked.event === "form_rows_wake");
  const received = agent.lines.filter((line) => line.picked.event === "form_rows_in");
  const sent = wakes.filter((line) => line.picked.outcome === "sent");
  const wake = sent[0] ?? null;

  if (gateway.total === 0) failures.push("Observability returned no events at all for context-mcp-staging in the window: nothing to judge, so this is not a pass");
  else if (wakes.length === 0) failures.push("the gateway logged no form_rows_wake: form wakes may be off on staging, the persona's workspace may not be on its object yet, or the alarm did not run");
  else if (sent.length === 0) failures.push(`the gateway's wake was not sent (${wakes.map((line) => describe(line.picked)).join("; ")})`);
  if (wake) {
    if (wake.picked.rows !== "1") failures.push(`the wake named ${wake.picked.rows} rows, not the one submitted`);
    if (wake.at && wake.at < submittedAt + windowMs - 5_000) failures.push("the wake went before the 2-minute window closed");
  }
  if (wakes.length > 1) failures.push(`the gateway logged ${wakes.length} form_rows_wake lines, not 1: the sheet no form names woke, or other staging traffic overlapped this run`);

  const queued = received.filter((line) => line.picked.outcome === "queued");
  if (agent.total === 0) failures.push("Observability returned no events at all for context-agent-staging in the window: nothing to judge, so this is not a pass");
  else if (queued.length === 0) {
    const noChat = received.some((line) => line.picked.outcome === "no_chat");
    if (noChat) failures.push("the Context wake was handed over, but Tex has no chat for the persona on staging (form_rows_in outcome=no_chat): text staging's Tex from the persona's number once, then run again");
    else if (received.length === 0) failures.push("the texting Worker logged no form_rows_in: the receiver missed the wake, or the persona has no Tex chat on staging");
    else failures.push(`the texting Worker did not queue the wake (${received.map((line) => describe(line.picked)).join("; ")})`);
  }
  if (queued.length > 1) failures.push(`the texting Worker queued ${queued.length} wakes, not 1`);
  return { ok: failures.length === 0, wake, received: queued[0] ?? null, failures };
}
