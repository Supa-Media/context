import assert from "node:assert/strict";
import test from "node:test";
import { physicalName, Registry } from "./pool/registry.mjs";

function registryWorld({ name = "pr42", pullState = "closed", number = 42, repo = "Supa-Media/context", githubUnavailable = false } = {}) {
  const data = new Map();
  const calls = [];
  let alarm;
  let rejectPurge = false;
  let onPurge;
  let transactionQueue = Promise.resolve();
  const storage = {
    get: async (key) => data.get(key),
    put: async (key, value) => data.set(key, value),
    delete: async (key) => data.delete(key),
    list: async ({ prefix, startAfter = "", limit }) =>
      new Map([...data].sort().filter(([key]) => key.startsWith(prefix) && key > startAfter).slice(0, limit)),
    getAlarm: async () => alarm ?? null,
    setAlarm: async (time) => { alarm = time; },
    deleteAlarm: async () => { alarm = undefined; },
    transaction(run) {
      const pending = transactionQueue.then(() => run(storage));
      transactionQueue = pending.catch(() => {});
      return pending;
    },
  };
  const state = { id: { name }, storage };
  const namespace = {
    getByName(objectName, options) {
      return { async fetch(url, init) {
        calls.push({ objectName, options, url, init });
        await onPurge?.();
        return new Response(null, { status: rejectPurge ? 503 : 204 });
      } };
    },
  };
  const fetchImpl = async (url, init) => {
    assert.equal(url, "https://api.github.com/repos/Supa-Media/context/pulls/42");
    assert.equal(init.redirect, "manual");
    if (githubUnavailable) throw new Error("GitHub unavailable");
    return Response.json({ state: pullState, number, base: { repo: { full_name: repo } } });
  };
  const now = () => 10_000;
  const make = () => new Registry(state, { LIVE_TICKET: namespace, EMULATORS: namespace, PRESENCE_ROOM: namespace }, { now, fetchImpl });
  let registry = make();
  return {
    register(binding = "LIVE_TICKET", name = "same") {
      return registry.fetch(new Request("https://pool.invalid/register", {
        method: "POST",
        body: JSON.stringify({ binding, name }),
      }));
    },
    async alarm() {
      alarm = undefined;
      await registry.alarm();
    },
    restart() { registry = make(); },
    github(update) {
      ({ pullState = pullState, number = number, repo = repo, githubUnavailable = githubUnavailable } = update);
    },
    oldCompletedRegistry() { data.set("revoked", true); },
    failPurge(value) { rejectPurge = value; },
    onPurge(callback) { onPurge = callback; },
    calls,
    time: () => alarm,
  };
}

test("registers allowed names and revokes before purging only this tenant", async () => {
  const world = registryWorld();
  assert.equal((await world.register("WORKSPACE_STORE")).status, 400);
  assert.equal((await world.register("LIVE_TICKET", "")).status, 400);
  assert.equal((await world.register("LIVE_TICKET", '["pr77","same"]')).status, 204);
  assert.equal((await world.register("LIVE_TICKET", '["pr77","same"]')).status, 204);
  assert.equal(world.time(), 10_000 + 86_400_000);
  world.onPurge(async () => { assert.equal((await world.register()).status, 410); });
  await world.alarm();
  assert.equal(world.calls.length, 1);
  assert.deepEqual(world.calls[0], {
    objectName: physicalName("pr42", '["pr77","same"]'),
    options: { locationHint: "enam" },
    url: "https://pool.invalid/purge",
    init: { method: "DELETE", headers: { "x-preview-purge": "1" } },
  });
  world.restart();
  assert.equal((await world.register()).status, 410);
  assert.equal(world.time(), undefined);
});

test("keeps state when GitHub has not verified closure of this exact pull request", async () => {
  for (const options of [{ pullState: "open" }, { number: 43 }, { repo: "somewhere/context" }, { githubUnavailable: true }]) {
    const world = registryWorld(options);
    await world.register();
    await world.alarm();
    assert.equal(world.calls.length, 0);
    assert.ok(world.time());
    assert.equal((await world.register()).status, 204);
  }
});

test("bounds purge batches and retries failed work after restart", async () => {
  const world = registryWorld();
  for (let index = 0; index < 35; index++) {
    assert.equal((await world.register("LIVE_TICKET", String(index))).status, 204);
  }
  world.failPurge(true);
  await world.alarm();
  assert.ok(world.calls.length > 0 && world.calls.length < 35);
  assert.ok(world.time());
  world.restart();
  world.failPurge(false);
  for (let round = 0; world.time() && round < 10; round++) await world.alarm();
  assert.equal(world.time(), undefined);
  assert.equal(new Set(world.calls.map((call) => call.objectName)).size, 35);
  assert.equal((await world.register()).status, 410);
});

test("accounts for the emulator only under its fixed name", async () => {
  const world = registryWorld();
  assert.equal((await world.register("EMULATORS", "arbitrary")).status, 400);
  assert.equal((await world.register("EMULATORS", "all")).status, 204);
  await world.alarm();
  assert.deepEqual(world.calls.map(({ objectName }) => objectName), [physicalName("pr42", "all")]);
});

function generation(response) {
  assert.equal(response.status, 204);
  return response.headers.get("x-preview-generation");
}

test("a reopened PR gets one new persistent generation after the previous generation is purged", async () => {
  const world = registryWorld();
  assert.equal(generation(await world.register()), "0");
  assert.equal(physicalName("pr42", "same", 0), '["pr42","same"]');
  world.onPurge(async () => {
    world.github({ pullState: "open" });
    assert.equal((await world.register()).status, 410);
  });
  world.failPurge(true);
  await world.alarm();
  assert.equal((await world.register()).status, 410);
  world.restart();
  world.failPurge(false);
  await world.alarm();
  const concurrent = await Promise.all([world.register(), world.register()]);
  assert.deepEqual(concurrent.map(generation), ["1", "1"]);
  world.restart();
  assert.equal(generation(await world.register()), "1");
  world.github({ pullState: "closed" });
  await world.alarm();
  assert.deepEqual(world.calls.map(({ objectName }) => objectName), [
    physicalName("pr42", "same", 0), physicalName("pr42", "same", 0), physicalName("pr42", "same", 1),
  ]);
  world.github({ pullState: "open" });
  assert.equal(generation(await world.register()), "2");
});

test("legacy completed revocation requires GitHub to confirm the exact PR reopened", async () => {
  const world = registryWorld();
  world.oldCompletedRegistry();
  for (const options of [
    { pullState: "open", number: 43 },
    { number: 42, repo: "other/context" },
    { repo: "Supa-Media/context", githubUnavailable: true },
  ]) {
    world.github(options);
    assert.equal((await world.register()).status, 410);
  }
  world.github({ githubUnavailable: false });
  assert.equal(generation(await world.register()), "1");
});


test("tracks presence rooms for tenant cleanup", async () => {
  const world = registryWorld();
  assert.equal((await world.register("PRESENCE_ROOM", "")).status, 400);
  assert.equal((await world.register("PRESENCE_ROOM", "note-id")).status, 204);
  await world.alarm();
  assert.deepEqual(world.calls.map(({ objectName }) => objectName), [physicalName("pr42", "note-id")]);
});
