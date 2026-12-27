import assert from "node:assert/strict";
import { test } from "node:test";

import { deletePreview, sweep, SWEEP_EMPTY_MS } from "./cleanup.mjs";

const env = { CLOUDFLARE_API_TOKEN: "t", CLOUDFLARE_ACCOUNT_ID: "gateway" };

/** A fake account: closed previews #7 (a large bucket) and #8, each with a key. Every object deletion takes a second. */
function account({ objects = 1000 } = {}) {
  const clock = { at: 0 };
  const buckets = new Map([
    ["pr7-ctx-a", new Set(Array.from({ length: objects }, (_, i) => `n${i}`))],
    ["pr8-ctx-b", new Set(["n0"])],
  ]);
  const tokens = new Map([["k7", "Context — pr7-ctx-a"], ["k8", "Context — pr8-ctx-b"]]);
  const calls = [];
  const api = {
    async request(method, path) {
      calls.push(`${method} ${path}`);
      const [route] = path.split("?");
      const object = route.match(/\/r2\/buckets\/([^/]+)\/objects\/(.+)$/);
      if (object) {
        clock.at += 1000;
        buckets.get(object[1]).delete(object[2]);
        return {};
      }
      const list = route.match(/\/r2\/buckets\/([^/]+)\/objects$/);
      if (list) return [...buckets.get(list[1])].slice(0, 1000).map((key) => ({ key }));
      const bucket = route.match(/\/r2\/buckets\/([^/]+)$/);
      if (bucket) {
        buckets.delete(bucket[1]);
        return {};
      }
      if (route.endsWith("/r2/buckets")) return [...buckets.keys()].map((name) => ({ name }));
      if (route.endsWith("/tokens")) return [...tokens].map(([id, name]) => ({ id, name }));
      if (method === "DELETE" && route.includes("/tokens/")) tokens.delete(route.split("/").pop());
      return [];
    },
  };
  return { api, buckets, tokens, calls, now: () => clock.at };
}

const options = (fake) => ({ api: fake.api, now: fake.now, runWrangler: () => {}, log: () => {} });

test("a preview's keys are revoked before its storage is emptied", async () => {
  const fake = account({ objects: 3 });
  await deletePreview(env, 7, options(fake));
  const revoked = fake.calls.findIndex((call) => call.startsWith("DELETE") && call.endsWith("/tokens/k7"));
  const emptied = fake.calls.findIndex((call) => call.startsWith("DELETE") && call.includes("/objects/"));
  assert.ok(revoked !== -1 && emptied !== -1 && revoked < emptied);
});

test("one large preview does not keep the sweep from the next", async () => {
  const fake = account();
  const logs = [];
  const open = { openPullRequests: async () => [] };
  const result = await sweep(env, { ...options(fake), ...open, log: (line) => logs.push(line) });
  assert.ok(fake.now() < SWEEP_EMPTY_MS + 60_000, "the large bucket stopped at its time limit");
  assert.ok(fake.buckets.get("pr7-ctx-a").size > 0);
  assert.equal(fake.buckets.has("pr8-ctx-b"), false);
  assert.equal(fake.tokens.size, 0);
  assert.deepEqual(result.unfinished, ["7"]);
  assert.deepEqual(result.leftovers, []);
  assert.ok(!logs.some((line) => line.includes("#7: verified")));
  assert.equal(logs.at(-1), "0 live preview(s); 1 closed preview(s) cleaned up; 1 left for the next sweep.");

  // Each later sweep carries on from where the last stopped, until the bucket is gone.
  for (let sweeps = 0; fake.buckets.has("pr7-ctx-a") && sweeps < 10; sweeps += 1) {
    await sweep(env, { ...options(fake), ...open });
  }
  assert.equal(fake.buckets.has("pr7-ctx-a"), false);
});

test("a delete of one preview has no time limit", async () => {
  const fake = account();
  assert.deepEqual(await deletePreview(env, 7, options(fake)), []);
  assert.equal(fake.buckets.has("pr7-ctx-a"), false);
});
