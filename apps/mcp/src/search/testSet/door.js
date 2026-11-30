/**
 * The search Test Set's door (docs/decisions/search/search-suite.md): main's search workflows reach the sealed cases
 * here, each call carrying a GitHub OIDC token checked by `oidc.js`. The counts (no words) are open to anyone.
 *
 *   GET  /tex-eval/search/counts          { cases, byKind }
 *   POST /tex-eval/v1/search/runs         { pr, sha, base, change? } -> { run, cases } within the caps, else 429 { error }
 *   POST /tex-eval/v1/search/runs/result  { run, branch: [{ id, rank }], main: [...] } -> { verdict }
 *   POST /tex-eval/v1/search/seed         { cases } -> { kept, skipped, counts } (never overwrites)
 *
 * They are the paths the search workflows called on Tex's eval service, kept so `scripts/search-test-set.mjs` needed
 * no change; `tex-eval` stays a reserved route word (`workspacePath.js`).
 * `SEARCH_TEST_SET_RUNS = "off"` (staging, previews) leaves only the counts: no workflow runs there.
 */

import { Refused, githubKeys, verify } from "./oidc.js";
import { askSearchTestSet } from "./store.js";

/** Each path's operation, the door its token must name, and its method. */
const ROUTES = new Map([
  ["/tex-eval/search/counts", { op: "counts", method: "GET" }],
  ["/tex-eval/v1/search/runs", { op: "start", door: "search-run" }],
  ["/tex-eval/v1/search/runs/result", { op: "finish", door: "search-run" }],
  ["/tex-eval/v1/search/seed", { op: "seed", door: "search-seed" }],
]);

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" } });

/** Every path this door answers. */
export const SEARCH_TEST_SET_PATHS = Object.freeze([...ROUTES.keys()]);

/** Whether this door answers the path. */
export function isSearchTestSetPath(pathname) {
  return ROUTES.has(pathname);
}

/** The door, with GitHub's keys passed in so tests can sign their own. */
export async function handleSearchTestSet(request, env, keys = githubKeys) {
  const route = ROUTES.get(new URL(request.url).pathname);
  if (!route) return json({ error: "not_found" }, 404);
  if (request.method !== (route.method ?? "POST")) return json({ error: "method_not_allowed" }, 405);
  if (!env?.SEARCH_TEST_SET) return json({ error: "not_implemented", error_description: "This deployment keeps no search Test Set." }, 501);
  let ask = {};
  if (route.door) {
    if (env.SEARCH_TEST_SET_RUNS === "off") return json({ error: "this deployment runs no search Test Set" }, 404);
    let claims;
    try {
      claims = await verify(request.headers.get("authorization"), route.door, keys);
    } catch (error) {
      if (error instanceof Refused) return json({ error: error.message }, 401);
      throw error;
    }
    let body = null;
    try {
      body = await request.json();
    } catch {
      body = null;
    }
    const ghRun = String(claims.run_id);
    if (route.op === "start") ask = { pr: body?.pr, sha: body?.sha, base: body?.base, change: body?.change, ghRun };
    else if (route.op === "finish") ask = { run: body?.run, branch: body?.branch, main: body?.main, ghRun };
    else ask = { cases: body?.cases, ghRun };
  }
  const answer = await askSearchTestSet(env, route.op, ask);
  const out = new Response(answer.body, answer);
  out.headers.set("access-control-allow-origin", "*");
  out.headers.set("cache-control", "no-store");
  return out;
}
