/**
 * The daily sweep (`src/sweep.js`, SUPA-207): behind CONTEXT_CLAUDE_PUSH_WAKE, off by default. Sabotage: make
 * `sweepOn` return true for an unset flag and the flag-off tests fail; drop the `sweptDay` check and the same-day test fails.
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { FORGET_AFTER_MS, SWEEP_ITEM, SWEEP_REGISTRY, dayOf, dueBots, markSwept, rememberBot, runSweep, sweepOn } from "../src/sweep.js";

register("./stubs/loader.mjs", import.meta.url);
const worker = (await import("../src/index.js")).default;

/** Just enough of a Durable Object's storage: get, put, delete and list by prefix. */
function memoryStorage() {
  const map = new Map();
  return {
    map,
    async get(key) { return map.get(key); },
    async put(key, value) { map.set(key, structuredClone(value)); },
    async delete(key) { return map.delete(key); },
    async list({ prefix = "" } = {}) { return new Map([...map].filter(([key]) => key.startsWith(prefix)).sort(([a], [b]) => a.localeCompare(b))); },
  };
}

const AT = Date.UTC(2026, 11, 17, 13, 17);
const ada = { workspaceId: "ws_1", bot: "tex-worker", owner: "@ada", botName: "Tex Worker", batchMinutes: 15 };
const bob = { workspaceId: "ws_1", bot: "urkel", owner: "@ada", botName: "Urkel" };

/** A registry over one storage and the bots' own objects, recording what each was delivered. */
function world({ fail = new Set() } = {}) {
  const storage = memoryStorage();
  const delivered = [];
  const registry = { due: (now) => dueBots(storage, now), mark: (key, now) => markSwept(storage, key, now) };
  const deliverTo = (who) => ({
    async deliver(ask) {
      if (fail.has(who.bot)) throw new Error("down");
      delivered.push(ask);
      return { ok: true };
    },
  });
  return { storage, delivered, registry, deliverTo };
}

test("sweep: the flag is off unless set on, 1 or true", () => {
  assert.equal(sweepOn({}), false);
  assert.equal(sweepOn(undefined), false);
  assert.equal(sweepOn({ CONTEXT_CLAUDE_PUSH_WAKE: "" }), false);
  assert.equal(sweepOn({ CONTEXT_CLAUDE_PUSH_WAKE: "off" }), false);
  assert.equal(sweepOn({ CONTEXT_CLAUDE_PUSH_WAKE: "0" }), false);
  for (const on of ["on", "1", "true", " ON "]) assert.equal(sweepOn({ CONTEXT_CLAUDE_PUSH_WAKE: on }), true, on);
});

test("sweep: flag off, the cron delivers nothing and never reads the registry", async () => {
  const w = world();
  await rememberBot(w.storage, ada, AT);
  let read = false;
  const result = await runSweep({ env: {}, registry: { due: async () => ((read = true), []), mark: async () => {} }, deliverTo: w.deliverTo, now: AT });
  assert.deepEqual(result, { swept: 0, failed: 0, skipped: "flag_off" });
  assert.equal(read, false);
  assert.equal(w.delivered.length, 0);
});

test("sweep: flag on, each remembered bot gets one non-urgent sweep item with its batch window", async () => {
  const w = world();
  await rememberBot(w.storage, ada, AT - 3600_000);
  await rememberBot(w.storage, bob, AT - 3600_000);
  const result = await runSweep({ env: { CONTEXT_CLAUDE_PUSH_WAKE: "on" }, registry: w.registry, deliverTo: w.deliverTo, now: AT });
  assert.deepEqual(result, { swept: 2, failed: 0 });
  assert.deepEqual(w.delivered.map((ask) => ask.bot).sort(), ["tex-worker", "urkel"]);
  for (const ask of w.delivered) {
    assert.deepEqual(ask.item, SWEEP_ITEM);
    assert.equal(ask.urgent, false, "a sweep waits for the batch like any non-urgent item");
    assert.equal(ask.owner, "@ada");
  }
  assert.equal(w.delivered.find((ask) => ask.bot === "tex-worker").batchMinutes, 15);
  assert.equal(w.delivered.find((ask) => ask.bot === "urkel").batchMinutes, undefined, "no window on the card: the runner's default");
});

test("sweep: a bot swept today is not swept again the same day, and is the next", async () => {
  const w = world();
  await rememberBot(w.storage, ada, AT);
  const env = { CONTEXT_CLAUDE_PUSH_WAKE: "true" };
  assert.equal((await runSweep({ env, registry: w.registry, deliverTo: w.deliverTo, now: AT })).swept, 1);
  assert.equal((await runSweep({ env, registry: w.registry, deliverTo: w.deliverTo, now: AT + 60_000 })).swept, 0, "a retried cron sends nothing twice");
  await rememberBot(w.storage, ada, AT + 3600_000);
  assert.equal((await runSweep({ env, registry: w.registry, deliverTo: w.deliverTo, now: AT + 3600_000 })).swept, 0, "a new delivery keeps the day it was swept");
  assert.equal((await runSweep({ env, registry: w.registry, deliverTo: w.deliverTo, now: AT + 24 * 3600_000 })).swept, 1);
});

test("sweep: one bot failing never stops the rest, and is tried again on the next cron", async () => {
  const w = world({ fail: new Set(["tex-worker"]) });
  await rememberBot(w.storage, ada, AT);
  await rememberBot(w.storage, bob, AT);
  const env = { CONTEXT_CLAUDE_PUSH_WAKE: "on" };
  assert.deepEqual(await runSweep({ env, registry: w.registry, deliverTo: w.deliverTo, now: AT }), { swept: 1, failed: 1 });
  const due = await dueBots(w.storage, AT + 60_000);
  assert.deepEqual(due.map((entry) => entry.who.bot), ["tex-worker"]);
});

test("sweep: a bot nothing reached for two weeks is forgotten", async () => {
  const w = world();
  await rememberBot(w.storage, ada, AT - FORGET_AFTER_MS - 1);
  await rememberBot(w.storage, bob, AT);
  assert.deepEqual((await dueBots(w.storage, AT)).map((entry) => entry.who.bot), ["urkel"]);
  assert.equal(w.storage.map.size, 1);
});

test("sweep: the registry keeps ids, names and the window, never an item", async () => {
  const w = world();
  await rememberBot(w.storage, { ...ada, item: { type: "mail", note: "a/mail/ada.md" }, urgent: true }, AT);
  const [entry] = [...w.storage.map.values()];
  assert.deepEqual(entry, { who: { workspaceId: "ws_1", bot: "tex-worker", owner: "@ada", botName: "Tex Worker" }, batchMinutes: 15, seenAt: AT, sweptDay: null });
  assert.equal(dayOf(AT), "2026-12-17");
});

/** The Worker's own wiring: a fake namespace whose objects record their calls. */
function namespace() {
  const calls = [];
  const object = (name) => new Proxy({}, { get: (_, method) => async (...args) => (calls.push({ name, method, args }), method === "sweepDue" ? [] : { ok: true }) });
  return { calls, ns: { idFromName: (name) => name, get: (id) => object(id) } };
}
const deliverRequest = () => new Request("https://bot-runner/deliver", { method: "POST", body: JSON.stringify({ workspaceId: "ws_1", bot: "tex-worker", owner: "@ada", botName: "Tex Worker", item: { type: "mail", note: "a/mail/ada.md" }, urgent: false }) });

test("sweep wiring: flag off, a delivery remembers nothing and the cron calls no object", async () => {
  const { calls, ns } = namespace();
  const env = { BOT_RUNNER_DO: ns };
  assert.equal((await worker.fetch(deliverRequest(), env, { waitUntil: () => {} })).status, 200);
  assert.deepEqual(calls.map((call) => call.method), ["deliver"]);
  await worker.scheduled({ scheduledTime: AT }, env, { waitUntil: () => {} });
  assert.deepEqual(calls.map((call) => call.method), ["deliver"]);
});

test("sweep wiring: flag on, a delivery is remembered on the registry and the cron reads it", async () => {
  const { calls, ns } = namespace();
  const env = { BOT_RUNNER_DO: ns, CONTEXT_CLAUDE_PUSH_WAKE: "on" };
  const waits = [];
  await worker.fetch(deliverRequest(), env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.deepEqual(calls.map((call) => [call.name, call.method]), [["ws_1:tex-worker", "deliver"], [SWEEP_REGISTRY, "sweepRemember"]]);
  await worker.scheduled({ scheduledTime: AT }, env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.deepEqual(calls.at(-1), { name: SWEEP_REGISTRY, method: "sweepDue", args: [AT] });
});
