// The search Test Set's door and object in the gateway (src/search/testSet/): only main's search workflows, by GitHub
// OIDC, reach the cases; the counts carry no words; runs are capped; the verdict is scored here; and the cases Tex's
// eval service held are copied in once, service to service.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SearchTestSetObject } from "../src/search/testSet/store.js";
import { handleSearchTestSet, isSearchTestSetPath } from "../src/search/testSet/door.js";
import { searchProblemWith, searchVerdict } from "../src/search/testSet/rules.js";
import { AUDIENCE, WORKFLOWS } from "../src/search/testSet/oidc.js";

const SHA = "a".repeat(40);
const BASE = "b".repeat(40);
const CASE = (id, extra = {}) => ({ id, set: "test", query: "where is the plan", as: "@dev", expect: ["@supa/plan.md"], notes: { "@supa/plan.md": "the plan" }, kind: "lookup", ...extra });

function memoryStorage() {
  const map = new Map();
  return {
    map,
    async get(k) {
      return structuredClone(map.get(k));
    },
    async put(k, v) {
      map.set(k, structuredClone(v));
    },
    async list({ prefix }) {
      return new Map([...map].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, structuredClone(v)]));
    },
  };
}

/** One object behind a namespace stub, as `objectByName` reaches it. */
function namespaceOf(object) {
  return { idFromName: (name) => name, get: () => ({ fetch: (request) => object.fetch(request) }) };
}

const keyPair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", keyPair.publicKey)), kid: "k1" };
const keys = async () => [jwk];
const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
async function token(door, over = {}) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: "https://token.actions.githubusercontent.com", aud: AUDIENCE, exp: now + 300, iat: now, repository: "Supa-Media/context", ref: "refs/heads/main", job_workflow_ref: WORKFLOWS[door], run_id: "77", ...over };
  const head = `${b64({ alg: "RS256", kid: "k1" })}.${b64(claims)}`;
  const sig = Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", keyPair.privateKey, new TextEncoder().encode(head))).toString("base64url");
  return `Bearer ${head}.${sig}`;
}

function world() {
  const storage = memoryStorage();
  const env = {};
  const object = new SearchTestSetObject({ storage }, env);
  env.SEARCH_TEST_SET = namespaceOf(object);
  const call = (path, { method = "POST", auth, body } = {}) =>
    handleSearchTestSet(new Request(`https://mcp.example${path}`, { method, headers: auth ? { authorization: auth } : {}, ...(body ? { body: JSON.stringify(body) } : {}) }), env, keys);
  return { storage, env, call };
}

test("the door answers the paths the search workflows called on the eval service", () => {
  for (const path of ["/tex-eval/search/counts", "/tex-eval/v1/search/runs", "/tex-eval/v1/search/runs/result", "/tex-eval/v1/search/seed"]) assert.ok(isSearchTestSetPath(path), path);
  // The Tex Test Set's own paths are not this door's.
  for (const path of ["/tex-eval/counts", "/tex-eval/v1/runs", "/tex-eval/v1/seed"]) assert.ok(!isSearchTestSetPath(path), path);
});

test("seeding, counting, running and scoring, each by its own workflow", async () => {
  const { call } = world();
  const seeded = await (await call("/tex-eval/v1/search/seed", { auth: await token("search-seed"), body: { cases: [CASE("one"), CASE("two", { kind: "people" }), { id: "Bad" }] } })).json();
  assert.deepEqual(seeded.kept, ["one", "two"]);
  assert.equal(seeded.skipped.length, 1);
  const again = await (await call("/tex-eval/v1/search/seed", { auth: await token("search-seed"), body: { cases: [CASE("one", { query: "changed" })] } })).json();
  assert.deepEqual(again.kept, [], "a seed never overwrites a case");

  const counts = await call("/tex-eval/search/counts", { method: "GET" });
  assert.equal(counts.headers.get("access-control-allow-origin"), "*");
  const body = await counts.text();
  assert.deepEqual(JSON.parse(body), { cases: 2, byKind: { lookup: 1, people: 1 } });
  assert.doesNotMatch(body, /where is the plan|plan\.md/, "the counts carry no word of a case");

  const started = await (await call("/tex-eval/v1/search/runs", { auth: await token("search-run"), body: { pr: 5, sha: SHA, base: BASE } })).json();
  assert.equal(started.cases.length, 2);
  assert.equal(started.cases[0].query, "where is the plan", "the run is handed the cases");
  const done = await (await call("/tex-eval/v1/search/runs/result", { auth: await token("search-run"), body: { run: started.run, branch: [{ id: "one", rank: 1 }, { id: "two", rank: 3 }], main: [{ id: "one", rank: 1 }, { id: "two", rank: 1 }] } })).json();
  assert.deepEqual(done.verdict, { pass: false, total: 2, first: 1, mainFirst: 2, top5: 2, mainTop5: 2 });
  // A second run on the same commit is past the cap.
  const capped = await call("/tex-eval/v1/search/runs", { auth: await token("search-run", { run_id: "78" }), body: { pr: 5, sha: SHA, base: BASE } });
  assert.equal(capped.status, 429);
});

// Sabotage: drop the workflow check in oidc.js `verify`, or accept a branch's ref, and these pass a stranger in.
test("no token, a wrong workflow, a branch's ref or another repository is refused", async () => {
  const { call } = world();
  const ask = (auth) => call("/tex-eval/v1/search/runs", { auth, body: { pr: 5, sha: SHA, base: BASE } });
  assert.equal((await ask(undefined)).status, 401);
  assert.equal((await ask(await token("search-seed"))).status, 401, "the seed workflow cannot start a run");
  assert.equal((await ask(await token("search-run", { ref: "refs/heads/evil" }))).status, 401);
  assert.equal((await ask(await token("search-run", { repository: "someone/fork" }))).status, 401);
  assert.equal((await ask(await token("search-run", { aud: "other" }))).status, 401);
  const forged = (await token("search-run")).replace(/\.[^.]+$/, ".AAAA");
  assert.equal((await ask(forged)).status, 401, "a token GitHub did not sign");
});

test("a deployment that runs no search Test Set answers counts only, and one without the object answers 501", async () => {
  const { env, call } = world();
  env.SEARCH_TEST_SET_RUNS = "off";
  assert.equal((await call("/tex-eval/v1/search/runs", { auth: await token("search-run"), body: { pr: 5, sha: SHA, base: BASE } })).status, 404);
  assert.equal((await call("/tex-eval/search/counts", { method: "GET" })).status, 200);
  delete env.SEARCH_TEST_SET;
  assert.equal((await call("/tex-eval/search/counts", { method: "GET" })).status, 501);
});

test("the rules: a case's shape, and an empty set passes", () => {
  assert.equal(searchProblemWith(CASE("ok")), null);
  assert.match(searchProblemWith(CASE("ok", { set: "dev" })), /set must be "test"/);
  assert.match(searchProblemWith(CASE("ok", { expect: ["plan.md"] })), /address/);
  assert.deepEqual(searchVerdict([], [], []), { pass: true, total: 0, first: 0, mainFirst: 0, top5: 0, mainTop5: 0 });
});
