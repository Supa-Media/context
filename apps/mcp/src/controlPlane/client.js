/**
 * The control-plane transport: the one `fetch` call every method in this
 * folder is built on, plus the shared error type and constants.
 *
 * The full contract (what each route means, and why the two-proof model in
 * `getStorageBinding` etc. is non-negotiable) is documented at the top of
 * `../controlPlane.js`, which this folder implements.
 */

/** How long a control-plane call may take before the gateway gives up. */
import { controlPlaneAnswer, sandboxGateOf } from "../labSandbox/policy.js";

export const CONTROL_PLANE_TIMEOUT_MS = 8_000;

/**
 * How long a note save's own bookkeeping may take: a row's access (`/gateway/privacy`) and a keyed note's version
 * (`/gateway/note-ids/wrote`, `adopt`, `removed`). Each tells the workspace's object first and then waits briefly for
 * it (`apps/convex/functions/lib/rowWatch/drain.ts` `GATEWAY_SETTLE`), so it is a few calls rather than one lookup.
 * Under the 8-second lookup timeout, a push that was not landing made every save answer "control plane unavailable:
 * timed out" although the control plane had taken it (2026-11-02).
 */
export const CONTROL_PLANE_WRITE_TIMEOUT_MS = 15_000;

/**
 * How long a website status, check or publish may take. These read the site's
 * pages from the bucket (and a publish writes a copy of each), so they are
 * real work rather than a lookup, and an agent waits for the answer anyway.
 */
export const CONTROL_PLANE_SITE_TIMEOUT_MS = 30_000;

/**
 * How long a batch of note moves may take. The control plane plans, judges
 * and moves every note's row before it answers, so a batch of 20 outlasted the
 * 8-second lookup timeout and every housekeeping move on a crowded folder came
 * back "could not start the moves right now" (2026-10-26). Under `move_notes`'s
 * own 60-second limit (`agent/slowMoves.js`), so the gateway's answer arrives first.
 */
export const CONTROL_PLANE_MOVE_BATCH_TIMEOUT_MS = 45_000;

/**
 * How long one note or folder move may take (`/gateway/moves/start`). The control plane moves the rows, and for
 * Archive marks and carries the twins, before it answers; an archive took about 10 s in production and every one came
 * back "could not start the move right now" from under the 8-second lookup timeout, although it had moved
 * (2026-11-03). Under `move_note`'s and `archive_note`'s own 45-second limit (`agent/slowMoves.js`).
 */
export const CONTROL_PLANE_MOVE_TIMEOUT_MS = 30_000;

/**
 * Cap on a control-plane response body.
 *
 * Small on purpose: every documented payload is a few hundred bytes, and the
 * gateway has no reason to buffer more from anything, including a service it
 * trusts. A trusted service having a bad day is still a way to exhaust a
 * Worker. A route that answers with a page of names (the tree's manifest)
 * passes its own, larger cap.
 */
export const CONTROL_PLANE_RESPONSE_BYTE_CAP = 256_000;

/** The environment key a bench world's own control-plane answers ride under (`benchWorld/controlPlane.js`). */
export const WORLD_CONTROL_PLANE = "BENCH_WORLD_CONTROL_PLANE";

/**
 * A control-plane call did not produce a usable answer.
 *
 * Carries a short reason for the gateway's own structured logs and nothing
 * else. It never carries the response body, the gateway secret, a token hash,
 * a workspace id, or a storage credential — an error string is the easiest
 * place in a system for a secret to escape, and this is the type that would
 * carry it.
 */
export class ControlPlaneError extends Error {
  /**
   * `status` is the control plane's HTTP status when there was one, and `null`
   * for a transport failure. Carried as a field rather than left to be parsed
   * back out of `reason`, because a caller that needs to tell one status from
   * another would otherwise match on a message — and a message is the thing
   * most likely to be reworded by somebody who does not know it is load
   * bearing.
   */
  constructor(reason, status = null, route = null) {
    super(`control plane unavailable: ${reason}`);
    this.name = "ControlPlaneError";
    this.reason = reason;
    this.status = status;
    /** The route that failed (`/gateway/note-ids/adopt`), set by `post` or the method that read its answer. */
    this.route = typeof route === "string" ? route : null;
  }

  /**
   * A short code a person can quote back, built from the route and the status or reason, never from the request:
   * `CP-NOTE-IDS-ADOPT-NOT-SERVED`, `CP-BINDING-503`. A client is shown this instead of the internal words
   * (Dev2, 2026-11-20: a failed save told the group "control plane unavailable" and had no code to give).
   */
  get code() {
    return controlPlaneErrorCode(this);
  }
}

const slug = (text) => String(text).toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

/** `ControlPlaneError.code` for any error that is one, else `null`. */
export function controlPlaneErrorCode(error) {
  if (!(error instanceof ControlPlaneError)) return null;
  const route = typeof error.route === "string" ? slug(error.route.replace(/^\/gateway\//, "")) : "";
  const why = Number.isInteger(error.status) ? String(error.status) : slug(String(error.reason ?? "").replace(/^status\s+/, "")) || "FAILED";
  return ["CP", route, why].filter((part) => part !== "").join("-");
}

/**
 * One `control_plane_failed` line for a control-plane call that gave no usable answer: the route, the status (or
 * `null` for a transport failure), the short reason and code, and how long it took. Never a body, a token or a path.
 */
export function logControlPlaneFailure(error, { ms = null } = {}) {
  try {
    if (!(error instanceof ControlPlaneError) || error.logged === true) return;
    Object.defineProperty(error, "logged", { value: true, enumerable: false });
    console.error(JSON.stringify({ event: "control_plane_failed", route: error.route, status: error.status, reason: slug(error.reason ?? "").toLowerCase(), code: error.code, ...(Number.isFinite(ms) ? { ms } : {}) }));
  } catch {
    // A log line never fails a call.
  }
}

/**
 * The answer a method read and could not use (`{served: false}`, `{ok: false}`, a missing field): a
 * `ControlPlaneError` naming its route, logged once. `served: false` is said as such, since it is the control plane
 * declining rather than a malformed answer.
 */
export function unusableAnswer(route, parsed, reason) {
  const error = new ControlPlaneError(parsed?.served === false ? "not served" : reason, null, route);
  logControlPlaneFailure(error);
  return error;
}

/** SHA-256 of a string, lowercase hex — the only form a token reaches Convex in. */
export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Loopback hosts, in the spellings `URL` produces.
 *
 * Lives here rather than in `oauth.js` because that module already imports from
 * this one; the reverse would be a cycle. Shared so "http is only ever
 * acceptable to this machine" is stated once instead of drifting between the
 * redirect-URI rules, the consent-URL check, and the control-plane URL check.
 */
export function isLoopbackHost(hostname) {
  return hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "localhost";
}

/**
 * The control-plane origin, trimmed, or "" when there is none usable.
 *
 * Every response on this channel can carry a decrypted storage secret, so it
 * must be encrypted in transit. The exception is loopback, for a control plane
 * running on the same machine during development — it cannot leave the host.
 * This used to exempt the literal hostname `control-plane.test` instead, which
 * put a cleartext carve-out for one specific name into a production code path
 * that no deployment could turn off; the test double is https and never needed it.
 */
function controlPlaneBase(env) {
  const base = typeof env?.CONTROL_PLANE_URL === "string" ? env.CONTROL_PLANE_URL.trim() : "";
  if (!base) return "";
  let url;
  try {
    url = new URL(base);
  } catch {
    return "";
  }
  if (url.protocol !== "https:" && !isLoopbackHost(url.hostname)) return "";
  return base.replace(/\/+$/, "");
}

/**
 * The settings the gateway cannot run without, by their wrangler names: an
 * empty list when both are usable. The gateway is a control-plane client and
 * nothing else, so a deployment missing either one refuses every request
 * (`src/index.js`) rather than degrading into some other access path. Names
 * only: a value never leaves this function, so the result can be printed.
 */
export function controlPlaneSettingProblems(env) {
  const problems = [];
  if (!controlPlaneBase(env)) problems.push("CONTROL_PLANE_URL");
  if (typeof env?.GATEWAY_SECRET !== "string" || env.GATEWAY_SECRET === "") problems.push("GATEWAY_SECRET");
  return problems;
}

function requireConfig(env) {
  const base = controlPlaneBase(env);
  const secret = typeof env?.GATEWAY_SECRET === "string" ? env.GATEWAY_SECRET : "";
  // Deliberately vague and deliberately fatal. The entry refuses every request
  // before a client is built (`controlPlaneSettingProblems`); this is the
  // second line for a caller that builds one anyway.
  if (!base || !secret) throw new ControlPlaneError("not configured");
  return { base, secret };
}

/**
 * The `post`/`required` pair every method group in this folder is built on.
 *
 * Constructed per request, mirroring `createControlPlane` itself: it holds
 * the gateway secret in memory for the life of one call and nothing else —
 * no connection pool, no memo, no module-level state that a reused isolate
 * could carry into the next tenant's request.
 */
export function createTransport(env, fetchImpl) {
  async function post(path, body, options = {}) {
    const started = Date.now();
    try {
      return await routed(path, body, options);
    } catch (error) {
      // Every failed call says which route and why, once, in this Worker's logs (Dev2, 2026-11-20).
      if (error instanceof ControlPlaneError) {
        if (error.route === null) error.route = path;
        logControlPlaneFailure(error, { ms: Date.now() - started });
      }
      throw error;
    }
  }

  async function routed(path, body, { timeoutMs = CONTROL_PLANE_TIMEOUT_MS, maxBytes = CONTROL_PLANE_RESPONSE_BYTE_CAP } = {}) {
    // A bench world's own answers (`benchWorld/controlPlane.js`): its environment has no control plane to send to.
    const world = env?.[WORLD_CONTROL_PLANE];
    if (typeof world === "function") {
      const answer = await world(path, body);
      if (answer === null) throw new ControlPlaneError("status 404", 404);
      return answer;
    }
    // A Lab test chat's turn (`labSandbox/policy.js`): only reads reach the control plane.
    const sandbox = sandboxGateOf(env);
    if (sandbox !== null) {
      const decided = controlPlaneAnswer(path, body, sandbox);
      if (decided.answer) return decided.answer;
      if (decided.refuse) throw new ControlPlaneError(`status ${decided.refuse}`, decided.refuse);
      if (decided.transform) return decided.transform(await sent(path, body, { timeoutMs, maxBytes }));
    }
    return await sent(path, body, { timeoutMs, maxBytes });
  }

  async function sent(path, body, { timeoutMs, maxBytes }) {
    const { base, secret } = requireConfig(env);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchImpl(`${base}${path}`, {
        method: "POST",
        headers: {
          // The secret appears here and nowhere else in the process.
          Authorization: `Bearer ${secret}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
        // "manual", not "error". workerd does not implement `redirect: "error"`
        // — fetch rejects with a TypeError before the request is made, and the
        // catch below flattens that to "request failed", so every control-plane
        // call fails identically and invisibly. This is the same defect that
        // stopped the email worker dead; see infra/email-worker/src/controlPlane.ts.
        //
        // "manual" keeps the intent: a redirect is surfaced as a response rather
        // than followed, and the status check below refuses anything that is not
        // a 200 — so no credential is replayed to a Location we did not choose.
        redirect: "manual",
      });
    } catch {
      // The caught error may quote the request — headers included. It is
      // dropped on the floor rather than wrapped. A call we gave up on says
      // so: "request failed" for a slow answer sent people hunting an outage
      // that was never there (2026-10-09).
      throw new ControlPlaneError(controller.signal.aborted ? "timed out" : "request failed");
    } finally {
      clearTimeout(timer);
    }

    if (!response || response.status !== 200) {
      // Status only. A control-plane error body is not something this worker
      // relays: it is written for operators, and the caller is an AI client on
      // the internet.
      throw new ControlPlaneError(
        `status ${response?.status ?? "none"}`,
        response?.status ?? null
      );
    }
    const declared = Number(response.headers?.get?.("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new ControlPlaneError("response too large");
    }
    let text;
    try {
      text = await response.text();
    } catch {
      throw new ControlPlaneError("response unreadable");
    }
    if (text.length > maxBytes) {
      throw new ControlPlaneError("response too large");
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new ControlPlaneError("response not json");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new ControlPlaneError("response not an object");
    }
    return parsed;
  }

  /**
   * Read one documented key out of a response, insisting the key was actually
   * present.
   *
   * The difference between `null` and `undefined` is load-bearing here. An
   * explicit `null` is the contract's "nothing matched" and is a clean refusal.
   * A *missing* key is a control plane that answered something other than what
   * this file documents — a version skew, a proxy, a wrong URL — and must not
   * be read as "nothing matched", because the same laxness would read a
   * `{"binding": undefined}` as "no binding" when the real answer might have
   * been a binding for the wrong tenant.
   */
  function required(parsed, key) {
    if (!(key in parsed)) throw new ControlPlaneError(`response missing ${key}`);
    return parsed[key];
  }

  return { post, required };
}
