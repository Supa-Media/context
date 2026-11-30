/**
 * The deploy order's `/health` wait (`wait-health.mjs`, docs/deploy-order.md): what counts as healthy, the commit and
 * contract checks, and that it gives up on time.
 *
 * Sabotage: drop the commit comparison in `judge` and "an old commit is not healthy yet" fails; flip the comparison in
 * `--max-contract` and "a Tex built against a newer contract stops the gateway" fails.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { compareVersions, judge, parseArgs, waitHealthy, workersDevUrl } from "./wait-health.mjs";

test("versions compare by number, not as text", () => {
  assert.equal(compareVersions("0.10.0", "0.9.9"), 1);
  assert.equal(compareVersions("0.4.0", "0.4"), 0);
  assert.equal(compareVersions("0.3.1", "0.4.0"), -1);
  assert.equal(compareVersions("1.0.0-rc.1", "1.0.0"), 0);
});

test("only a 200 with ok: true is healthy", () => {
  assert.equal(judge(200, { ok: true }), null);
  assert.match(judge(404, null), /404/);
  assert.match(judge(200, { ok: false }), /ok: true/);
  assert.match(judge(200, null), /ok: true/);
});

test("an old commit is not healthy yet", () => {
  assert.match(judge(200, { ok: true, commit: "aaaaaaaaaaaaaaaa" }, { commit: "bbbbbbbbbbbbbbbb" }), /not bbbbbbbbbbbb/);
  assert.equal(judge(200, { ok: true, commit: "bbbb" }, { commit: "bbbb" }), null);
});

test("the gateway must serve at least the contract Tex pins", () => {
  assert.match(judge(200, { ok: true, contract: "0.3.1" }, { minContract: "0.4.0" }), /older than 0\.4\.0/);
  assert.equal(judge(200, { ok: true, contract: "0.4.0" }, { minContract: "0.4.0" }), null);
  assert.match(judge(200, { ok: true }, { minContract: "0.4.0" }), /names no tex-contract/);
});

test("a Tex built against a newer contract stops the gateway", () => {
  assert.match(judge(200, { ok: true, contract: "0.5.0" }, { maxContract: "0.4.0" }), /newer than 0\.4\.0/);
  assert.equal(judge(200, { ok: true, contract: "0.3.1" }, { maxContract: "0.4.0" }), null);
});

test("flags parse, and a URL is required", () => {
  const opts = parseArgs(["https://w.example/health", "--name", "the gateway", "--commit", "abc", "--soft", "--timeout-ms", "5"]);
  assert.deepEqual([opts.name, opts.commit, opts.soft, opts.timeoutMs], ["the gateway", "abc", true, 5]);
  assert.throws(() => parseArgs([]), /usage/);
  assert.throws(() => parseArgs(["https://w.example/health", "--nope"]), /unknown flag/);
});

test("waits through a deploy's propagation, then gives up on time", async () => {
  let t = 0;
  const answers = [new Response("", { status: 404 }), Response.json({ ok: true, commit: "old" }), Response.json({ ok: true, commit: "new" })];
  const deps = { fetchImpl: async () => answers.shift(), sleep: async (ms) => void (t += ms), now: () => t, log: () => {} };
  assert.equal(await waitHealthy({ url: "https://w.example/health", name: "w", commit: "new", timeoutMs: 100, intervalMs: 10 }, deps), null);

  t = 0;
  const down = { ...deps, fetchImpl: async () => { throw new TypeError("fetch failed"); } };
  assert.match(await waitHealthy({ url: "https://w.example/health", name: "w", timeoutMs: 30, intervalMs: 10 }, down), /did not answer/);
  assert.ok(t <= 30);
});

test("a workers.dev Worker's URL comes from the account's subdomain", async () => {
  const fetchImpl = async (url, init) => {
    assert.match(url, /\/accounts\/acct\/workers\/subdomain$/);
    assert.equal(init.headers.authorization, "Bearer tok");
    return Response.json({ success: true, result: { subdomain: "fake-sub" } });
  };
  assert.equal(await workersDevUrl("context-agent", { token: "tok", account: "acct", fetchImpl }), "https://context-agent.fake-sub.workers.dev/health");
  await assert.rejects(workersDevUrl("context-agent", { token: "", account: "acct", fetchImpl }), /CLOUDFLARE_API_TOKEN/);
  assert.equal(parseArgs(["workers.dev:context-agent-staging"]).url, "workers.dev:context-agent-staging");
  assert.throws(() => parseArgs(["workers.dev:Bad/Name"]), /usage/);
});
