/**
 * SUPA-432 route 2 preview-only QA driver (brief section 6). Exists only when the generated preview config sets
 * QA_DRIVER=1. It requires the per-preview secret and exercises InjectSecrets -> githubCall -> githubFetch ->
 * GITHUB_STANDIN with dummy credentials only.
 */
import { InjectSecrets } from "./egress.js";

/** Constant-time comparison of two per-run QA secrets. */
function qaSecretMatches(given, expected) {
  if (typeof given !== "string" || typeof expected !== "string" || expected === "" || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

const qaJson = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * SUPA-432 route 2 preview-only QA driver (brief section 6). Exists only when the generated preview config sets
 * QA_DRIVER=1 and the request carries the per-run secret. It calls InjectSecrets then githubCall with the request,
 * so the real path driver -> InjectSecrets -> githubCall -> githubFetch -> GITHUB_STANDIN is exercised. No model
 * or GitHub sign-in, dummy credentials only.
 */
export async function qaGithubCall(request, env) {
  if (request.method !== "POST") return qaJson({ error: "method_not_allowed" }, 405);
  if (!qaSecretMatches(request.headers.get("x-qa-secret") ?? "", env.QA_DRIVER_SECRET ?? "")) return qaJson({ error: "forbidden" }, 403);
  let body;
  try { body = await request.json(); } catch { return qaJson({ error: "invalid_json" }, 400); }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return qaJson({ error: "invalid_request" }, 400);
  if (typeof body.url !== "string") return qaJson({ error: "invalid_url" }, 400);
  let url;
  try { url = new URL(body.url); } catch { return qaJson({ error: "invalid_url" }, 400); }
  if (url.protocol !== "https:" || url.hostname.toLowerCase() !== "api.github.com" || url.port !== "" || url.username || url.password) return qaJson({ error: "invalid_url" }, 400);
  const method = String(body.method ?? "GET").toUpperCase();
  if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(method)) return qaJson({ error: "invalid_method" }, 400);
  const headers = {};
  if (body.headers !== undefined) {
    if (body.headers === null || typeof body.headers !== "object" || Array.isArray(body.headers)) return qaJson({ error: "invalid_headers" }, 400);
    for (const [name, value] of Object.entries(body.headers)) {
      if (!/^[A-Za-z0-9-]{1,64}$/.test(name) || typeof value !== "string") return qaJson({ error: "invalid_headers" }, 400);
      headers[name] = value;
    }
  }
  const runKey = typeof body.runKey === "string" ? body.runKey.slice(0, 128) : "qa";
  const reserveMode = ["on", "log", "off"].includes(body.reserveMode) ? body.reserveMode : env.GITHUB_CALL_RESERVE === "on" ? "on" : env.GITHUB_CALL_RESERVE === "log" ? "log" : "off";
  const cacheEnabled = typeof body.cacheEnabled === "boolean" ? body.cacheEnabled : env.GITHUB_READ_CACHE === "1";
  if (!env.GITHUB_STANDIN) return qaJson({ error: "standin_missing" }, 403);
  // A deterministic valid Durable Object id for this preview's single QA runner object.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("qa-preview"));
  const runnerKey = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const props = {
    host: "api.github.com",
    header: "authorization",
    value: "Bearer qa-dummy-token",
    runnerKey,
    runKey,
    cacheEnabled,
    reserveMode,
    preview: true,
    standin: env.GITHUB_STANDIN,
  };
  const outgoing = new Request(url.href, {
    method,
    headers,
    ...(method === "GET" || method === "HEAD" ? {} : { body: typeof body.body === "string" ? body.body : "" }),
  });
  const shim = Object.create(InjectSecrets.prototype);
  shim.env = env;
  shim.ctx = { props };
  const response = await InjectSecrets.prototype.fetch.call(shim, outgoing);
  const headersOut = new Headers(response.headers);
  headersOut.set("x-qa-reserve", reserveMode);
  headersOut.set("x-qa-cache", cacheEnabled ? "on" : "off");
  headersOut.set("x-qa-standin", "present");
  return new Response(response.body, { status: response.status, headers: headersOut });
}
