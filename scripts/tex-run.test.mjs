/**
 * scripts/tex-run.mjs: the preview's wait on Supa-Media/tex. The case it exists for is the third test: GitHub's rate
 * limit must read as "pending" (exit 75), never as a failed preview (Hermes t_g0bi, 2026-12-09). Every value is fake.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { PENDING, isRateLimited, parseArgs, rateLimitWaitMs, run, stop } from "./tex-run.mjs";

const OPTS = parseArgs(["--workflow", "deploy-agent-preview.yml", "--key", "11-1", "--input", "pr=7", "--timeout-ms", "600000"]);

/** A fake GitHub: `answers` maps "METHOD path-prefix" to a list of responses, used in order (the last repeats). */
function fakeGitHub(answers) {
  const calls = [];
  let clock = 1_800_000_000_000;
  const fetch = async (url, init) => {
    const path = url.replace("https://api.github.com", "");
    calls.push({ method: init.method, path, ifNoneMatch: init.headers["if-none-match"] });
    const key = Object.keys(answers).find((k) => {
      const [m, p] = k.split(" ");
      return m === init.method && path.startsWith(p);
    });
    assert.ok(key, `unexpected call ${init.method} ${path}`);
    const list = answers[key];
    const a = list.length > 1 ? list.shift() : list[0];
    return new Response(a.status === 304 || a.status === 204 ? null : JSON.stringify(a.body ?? {}), { status: a.status, headers: a.headers ?? {} });
  };
  return {
    calls,
    deps: { token: "fake", fetch, now: () => clock, sleep: async (ms) => void (clock += ms), log: () => {}, out: () => {} },
    elapsed: () => clock - 1_800_000_000_000,
  };
}

const DISPATCH = { "POST /repos/Supa-Media/tex/actions/workflows/": [{ status: 204 }] };
const LISTED = { "GET /repos/Supa-Media/tex/actions/workflows/": [{ status: 200, body: { workflow_runs: [{ id: 99, display_title: "Agent preview for context#7 (11-1)" }] }, headers: { etag: '"a"' } }] };

test("a run that succeeds exits 0, and unchanged reads are conditional", async () => {
  const gh = fakeGitHub({
    ...DISPATCH,
    ...LISTED,
    "GET /repos/Supa-Media/tex/actions/runs/99": [
      { status: 200, body: { status: "in_progress" }, headers: { etag: '"r1"' } },
      { status: 304 },
      { status: 200, body: { status: "completed", conclusion: "success" } },
    ],
  });
  assert.equal(await run(OPTS, gh.deps), 0);
  const reads = gh.calls.filter((c) => c.path.startsWith("/repos/Supa-Media/tex/actions/runs/99"));
  assert.equal(reads.length, 3);
  assert.equal(reads[1].ifNoneMatch, '"r1"', "the second read sends the ETag, so a 304 costs no rate limit");
});

test("a run that fails exits 1", async () => {
  const gh = fakeGitHub({ ...DISPATCH, ...LISTED, "GET /repos/Supa-Media/tex/actions/runs/99": [{ status: 200, body: { status: "completed", conclusion: "failure" } }] });
  assert.equal(await run(OPTS, gh.deps), 1);
});

test("a rate limit that resets in time is waited out, not failed", async () => {
  const limited = { status: 403, body: { message: "API rate limit exceeded for user ID 1." }, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(1_800_000_000 + 120) } };
  const gh = fakeGitHub({
    ...DISPATCH,
    ...LISTED,
    "GET /repos/Supa-Media/tex/actions/runs/99": [limited, { status: 200, body: { status: "completed", conclusion: "success" } }],
  });
  assert.equal(await run(OPTS, gh.deps), 0);
  assert.ok(gh.elapsed() >= 120_000, "waited for the reset");
});

test("a rate limit that outlasts the deadline reports pending, never failure", async () => {
  const limited = { status: 403, body: { message: "API rate limit exceeded for user ID 1." }, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(1_800_000_000 + 3600) } };
  for (const at of ["POST", "LIST", "RUN"]) {
    const gh = fakeGitHub({
      "POST /repos/Supa-Media/tex/actions/workflows/": [at === "POST" ? limited : { status: 204 }],
      "GET /repos/Supa-Media/tex/actions/workflows/": at === "LIST" ? [limited] : LISTED["GET /repos/Supa-Media/tex/actions/workflows/"],
      "GET /repos/Supa-Media/tex/actions/runs/99": [limited],
    });
    assert.equal(await run(OPTS, gh.deps), PENDING, `throttled at ${at}`);
  }
});

test("a run still going at the deadline reports pending", async () => {
  const gh = fakeGitHub({ ...DISPATCH, ...LISTED, "GET /repos/Supa-Media/tex/actions/runs/99": [{ status: 200, body: { status: "in_progress" } }] });
  assert.equal(await run(OPTS, gh.deps), PENDING);
});

test("a refused dispatch, or a run that never starts while GitHub answers, is a failure", async () => {
  let gh = fakeGitHub({ "POST /repos/Supa-Media/tex/actions/workflows/": [{ status: 422, body: { message: "bad input" } }] });
  assert.equal(await run(OPTS, gh.deps), 1);
  gh = fakeGitHub({ ...DISPATCH, "GET /repos/Supa-Media/tex/actions/workflows/": [{ status: 200, body: { workflow_runs: [] } }] });
  assert.equal(await run(OPTS, gh.deps), 1);
});

test("rate-limit detection and waits", () => {
  const h = (o) => new Headers(o);
  assert.equal(isRateLimited(403, h({ "x-ratelimit-remaining": "0" })), true);
  assert.equal(isRateLimited(403, h({}), "You have exceeded a secondary rate limit"), true);
  assert.equal(isRateLimited(429, h({})), true);
  assert.equal(isRateLimited(403, h({ "x-ratelimit-remaining": "4000" }), "Resource not accessible by integration"), false);
  assert.equal(isRateLimited(404, h({ "x-ratelimit-remaining": "0" })), false);
  assert.equal(rateLimitWaitMs(h({ "retry-after": "30" })), 30_000);
  assert.equal(rateLimitWaitMs(h({ "x-ratelimit-reset": "100" }), 50_000), 51_000);
  assert.equal(rateLimitWaitMs(h({})), 60_000);
});

test("arguments", () => {
  assert.deepEqual(OPTS.inputs, { pr: "7" });
  assert.throws(() => parseArgs(["--workflow", "../x", "--key", "k"]));
  assert.throws(() => parseArgs(["--workflow", "a.yml"]));
  assert.throws(() => parseArgs(["--workflow", "a.yml", "--key", "k", "--input", "novalue"]));
});

const STOP = parseArgs(["--stop", "--workflow", "deploy-agent-preview.yml", "--key", "11-1", "--timeout-ms", "150000"]);
const listed = (id, status, key = "11-1") => ({ status: 200, body: { workflow_runs: [{ id, status, display_title: `Agent preview for context#7 (${key})` }] } });

test("--stop cancels the key's run once and waits for it to end", async () => {
  const gh = fakeGitHub({
    "GET /repos/Supa-Media/tex/actions/workflows/": [listed(99, "in_progress"), listed(99, "in_progress"), listed(99, "completed")],
    "POST /repos/Supa-Media/tex/actions/runs/99/cancel": [{ status: 202 }],
  });
  assert.equal(await stop(STOP, gh.deps), 0);
  assert.equal(gh.calls.filter((c) => c.method === "POST").length, 1);
});

test("--stop leaves a finished run and every other key's run alone", async () => {
  const done = fakeGitHub({ "GET /repos/Supa-Media/tex/actions/workflows/": [listed(99, "completed")] });
  assert.equal(await stop(STOP, done.deps), 0);
  const other = fakeGitHub({ "GET /repos/Supa-Media/tex/actions/workflows/": [listed(98, "in_progress", "12-1")] });
  assert.equal(await stop(STOP, other.deps), 0);
  assert.ok(other.elapsed() >= 20_000, "a run asked for a moment ago may not be listed yet");
  assert.deepEqual([...done.calls, ...other.calls].filter((c) => c.method === "POST"), []);
});

test("--stop reports pending when the run will not end in time", async () => {
  const gh = fakeGitHub({ "GET /repos/Supa-Media/tex/actions/workflows/": [listed(99, "in_progress")], "POST /repos/Supa-Media/tex/actions/runs/99/cancel": [{ status: 202 }] });
  assert.equal(await stop(STOP, gh.deps), PENDING);
});
