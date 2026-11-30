import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKOFF_MS, transientCause, withRetries } from "./cloudflare-retry.mjs";

const quiet = { sleep: async () => {}, log: () => {} };

test("Cloudflare's own failures are named; a failure of the command's own is not", () => {
  assert.equal(transientCause("✘ [ERROR] A request to the Cloudflare API failed.\n  Internal authentication error: internal server error [code: 10500]"), "code 10500");
  assert.equal(transientCause("fetch failed"), "fetch failed");
  assert.equal(transientCause("503 Service Unavailable"), "503 Service Unavailable");
  assert.equal(transientCause("✘ [ERROR] Authentication error [code: 10000]"), null);
  assert.equal(transientCause("✘ [ERROR] Could not resolve \"./missing\""), null);
  assert.equal(transientCause(""), null);
});

test("a 10500 is retried with backoff and said in the log, then the run succeeds", async () => {
  const outcomes = [{ code: 1, seen: "[code: 10500]" }, { code: 1, seen: "[code: 10500]" }, { code: 0, seen: "" }];
  const waited = [];
  const said = [];
  const inputs = [];
  const code = await withRetries("wrangler", [], {
    input: Buffer.from("value"),
    run: async (_c, _a, input) => (inputs.push(String(input)), outcomes.shift()),
    sleep: async (ms) => waited.push(ms),
    log: (line) => said.push(line),
  });
  assert.equal(code, 0);
  assert.deepEqual(waited, BACKOFF_MS.slice(0, 2));
  assert.deepEqual(inputs, ["value", "value", "value"], "every attempt gets the same stdin");
  assert.equal(said.length, 2);
  assert.match(said[0], /^::warning::Cloudflare failed on its own side \(code 10500\); retrying in 5 s, attempt 2 of 4\.$/);
  assert.doesNotMatch(said.join("\n"), /value/, "the stdin is never printed");
});

test("a failure of the command's own fails at once, and a transient one fails after the last wait", async () => {
  let runs = 0;
  assert.equal(await withRetries("wrangler", [], { ...quiet, run: async () => (runs++, { code: 3, seen: "Authentication error [code: 10000]" }) }), 3);
  assert.equal(runs, 1);
  runs = 0;
  assert.equal(await withRetries("wrangler", [], { ...quiet, run: async () => (runs++, { code: 1, seen: "[code: 10500]" }) }), 1);
  assert.equal(runs, BACKOFF_MS.length + 1);
});

test("the real command's exit code and stdin go through", async () => {
  const code = await withRetries(process.execPath, ["-e", "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>process.exit(s==='abc'?0:5))"], { ...quiet, input: Buffer.from("abc") });
  assert.equal(code, 0);
  assert.equal(await withRetries(process.execPath, ["-e", "process.exit(4)"], quiet), 4);
});
