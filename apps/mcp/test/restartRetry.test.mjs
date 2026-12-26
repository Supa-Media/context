// A workspace object restarted under a call by a deploy (SUPA-242 piece 3, `workspaceStore/restartRetry.js`): a read,
// or a write carrying an etag, is asked once more on a fresh stub; a write with no etag is sent once; the asks are
// bounded; `DO_RESTART_RETRIES=off` sends every call once.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `READ_OPS.has(op)` check dropped from `retryPlan` → "a read is asked again on a fresh stub" fails.
//  2. `carriesEtag` made to return true → "a write with no etag is sent once" fails.
//  3. `attempt >= MAX_ATTEMPTS` dropped → "the asks are bounded" never settles / fails.
//  4. `ws.open` dropped from `READ_OPS` → "opening a workspace is asked again after a restart" fails.
//  5. "ws.grep" put back in `READ_OPS` → "a grep is sent once" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import { workspaceClient } from "../src/workspaceStore/api.js";
import { callTexStore } from "../src/texStore/wire.js";
import { MAX_ATTEMPTS, isObjectRestart, restartSafeStub, retryDelay } from "../src/workspaceStore/restartRetry.js";

const CALL = "x-tex-call";
const opOf = (request) => JSON.parse(decodeURIComponent(request.headers.get(CALL))).op;

/** Cloudflare's error for a call caught by a deploy's restart. */
function resetError() {
  const error = new Error("Durable Object reset because its code was updated.");
  error.retryable = true;
  return error;
}

/**
 * A namespace whose stubs throw `failures` errors in all (made by `fail()`) before answering with `answer(request)`.
 * `stubs` counts the stubs made, `calls` every request seen as `{op, body}`.
 */
function flakyNamespace({ failures = 1, fail = resetError, answer = () => Response.json({ ok: true }) } = {}) {
  const seen = { stubs: 0, calls: [] };
  let left = failures;
  const namespace = {
    idFromName: (name) => name,
    get: () => {
      seen.stubs += 1;
      return {
        async fetch(request) {
          const body = request.body === null ? "" : await request.text();
          seen.calls.push({ op: opOf(request), body });
          if (left > 0) {
            left -= 1;
            throw fail();
          }
          return answer(request);
        },
      };
    },
  };
  return { namespace, seen };
}

const quiet = { sleep: async () => {}, random: () => 0.5, log: () => {} };
const stubOver = (namespace, env = {}, options = quiet) => restartSafeStub(() => namespace.get(namespace.idFromName("workspace:ws")), env, options);

test("a read is asked again on a fresh stub after the object restarted", async () => {
  const { namespace, seen } = flakyNamespace({ answer: () => Response.json({ home: "object" }) });
  const stub = stubOver(namespace);
  const answer = await (await callTexStore(stub, "ws.state", {}, new TextEncoder().encode(JSON.stringify({ workspaceId: "ws" })))).json();
  assert.deepEqual(answer, { home: "object" });
  assert.equal(seen.calls.length, 2);
  assert.deepEqual(seen.calls.map((call) => call.op), ["ws.state", "ws.state"]);
  assert.equal(seen.calls[1].body, seen.calls[0].body, "the second ask sends the same bytes");
  assert.equal(seen.stubs, 2, "the second ask goes to a fresh stub");
});

test("a grep is sent once: every cut-off grep landing again together is what kept a restarted object down", async () => {
  const { namespace, seen } = flakyNamespace();
  await assert.rejects(callTexStore(stubOver(namespace), "ws.grep", {}, new TextEncoder().encode("{}")), /reset/);
  assert.equal(seen.calls.length, 1);
});

test("the gateway's workspace client rides through a restart on a read", async () => {
  const { namespace, seen } = flakyNamespace({ answer: () => Response.json({ home: "object", rows: 3 }) });
  // The client's own stub, made with no test hooks: the real wait is short, so this stays fast.
  const client = workspaceClient({ WORKSPACE_STORE: namespace }, "ws");
  assert.deepEqual(await client.state(), { home: "object", rows: 3 });
  assert.equal(seen.calls.length, 2);
});

test("opening a workspace is asked again after a restart, and an overloaded object is not", async () => {
  const { namespace, seen } = flakyNamespace({ answer: () => Response.json({ home: "object", member: true }) });
  const client = workspaceClient({ WORKSPACE_STORE: namespace }, "ws");
  assert.deepEqual(await client.open("user_a"), { home: "object", member: true });
  assert.deepEqual(seen.calls.map((call) => call.op), ["ws.open", "ws.open"]);
  assert.equal(seen.calls[1].body, seen.calls[0].body);
  const busy = flakyNamespace({ fail: () => Object.assign(new Error("Durable Object is overloaded. Requests queued for too long."), { overloaded: true, retryable: true }) });
  await assert.rejects(workspaceClient({ WORKSPACE_STORE: busy.namespace }, "ws").open("user_a"), /overloaded/);
  assert.equal(busy.seen.calls.length, 1);
});

test("a body read (texBucket get) is asked again", async () => {
  const { namespace, seen } = flakyNamespace({ answer: () => new Response(null, { headers: { "x-tex-meta": encodeURIComponent("null") } }) });
  const client = workspaceClient({ WORKSPACE_STORE: namespace }, "ws");
  assert.equal(await client.bodies.get("notes/a.md"), null);
  assert.deepEqual(seen.calls.map((call) => call.op), ["get", "get"]);
});

test("a body put carrying an etag is asked again with the same bytes", async () => {
  const { namespace, seen } = flakyNamespace();
  const stub = stubOver(namespace);
  await callTexStore(stub, "put", { key: "notes/a.md", options: { onlyIf: { etagMatches: "e1" } } }, new TextEncoder().encode("# hello"));
  assert.equal(seen.calls.length, 2);
  assert.deepEqual(seen.calls.map((call) => call.body), ["# hello", "# hello"]);
  assert.equal(seen.stubs, 2);
});

test("a ws write carrying expectedEtag is asked again", async () => {
  const { namespace, seen } = flakyNamespace();
  const stub = stubOver(namespace);
  const fields = { workspaceId: "ws", path: "a.md", expectedEtag: "e1", text: "x" };
  await callTexStore(stub, "ws.collab.replace", {}, new TextEncoder().encode(JSON.stringify(fields)));
  assert.equal(seen.calls.length, 2);
  assert.deepEqual(JSON.parse(seen.calls[1].body), fields);
});

test("a moveMany is asked again only when every move carries an etag", async () => {
  const all = flakyNamespace();
  await callTexStore(stubOver(all.namespace), "ws.write.moveMany", {}, new TextEncoder().encode(JSON.stringify({ moves: [{ from: "a", to: "b", expectedEtag: "e" }] })));
  assert.equal(all.seen.calls.length, 2);
  const some = flakyNamespace();
  const body = JSON.stringify({ moves: [{ from: "a", to: "b", expectedEtag: "e" }, { from: "c", to: "d" }] });
  await assert.rejects(callTexStore(stubOver(some.namespace), "ws.write.moveMany", {}, new TextEncoder().encode(body)), /reset/);
  assert.equal(some.seen.calls.length, 1);
});

test("a write with no etag is sent once", async () => {
  for (const [op, fields, bytes] of [
    ["put", { key: "notes/a.md", options: {} }, new TextEncoder().encode("# hello")],
    ["ws.rows.put", {}, new TextEncoder().encode(JSON.stringify({ workspaceId: "ws", rows: [] }))],
    ["ws.opens.record", {}, new TextEncoder().encode(JSON.stringify({ workspaceId: "ws" }))],
    ["delete", { keys: ["notes/a.md"] }, undefined],
  ]) {
    const { namespace, seen } = flakyNamespace();
    await assert.rejects(callTexStore(stubOver(namespace), op, fields, bytes), /reset because its code was updated/, op);
    assert.equal(seen.calls.length, 1, op);
    assert.equal(seen.stubs, 1, op);
  }
});

test("the asks are bounded", async () => {
  const { namespace, seen } = flakyNamespace({ failures: Infinity });
  const lines = [];
  await assert.rejects(callTexStore(stubOver(namespace, {}, { ...quiet, log: (line) => lines.push(line) }), "ws.read", {}, new TextEncoder().encode("{}")), /reset/);
  assert.equal(seen.calls.length, MAX_ATTEMPTS);
  assert.equal(lines.length, MAX_ATTEMPTS - 1);
  assert.deepEqual(lines[0], { event: "object_restart_retry", op: "ws.read", kind: "read", attempt: 1 });
});

test("an overloaded object, or another failure, is not asked again", async () => {
  const overloaded = () => Object.assign(new Error("Durable Object is overloaded. Too many requests queued."), { retryable: true, overloaded: true });
  for (const fail of [overloaded, () => new Error("boom")]) {
    const { namespace, seen } = flakyNamespace({ fail });
    await assert.rejects(callTexStore(stubOver(namespace), "ws.read", {}, new TextEncoder().encode("{}")));
    assert.equal(seen.calls.length, 1);
  }
});

test("DO_RESTART_RETRIES=off sends every call once, on the stub as it is", async () => {
  const { namespace, seen } = flakyNamespace();
  const stub = stubOver(namespace, { DO_RESTART_RETRIES: "off" });
  await assert.rejects(callTexStore(stub, "ws.read", {}, new TextEncoder().encode("{}")), /reset/);
  assert.equal(seen.calls.length, 1);
  assert.equal(restartSafeStub(() => null, {}), null, "no binding, no stub");
});

test("which errors count as a restart", () => {
  assert.equal(isObjectRestart(resetError()), true);
  assert.equal(isObjectRestart(new Error("Durable Object reset because its code was updated.")), true);
  assert.equal(isObjectRestart(new Error("Network connection lost.")), true);
  assert.equal(isObjectRestart(Object.assign(new Error("anything"), { retryable: true })), true);
  assert.equal(isObjectRestart(Object.assign(new Error("Durable Object is overloaded."), { retryable: true, overloaded: true })), false);
  assert.equal(isObjectRestart(new Error("Durable Object is overloaded.")), false);
  assert.equal(isObjectRestart(new Error("Tex store get failed (500)")), false);
  assert.equal(isObjectRestart(null), false);
});

test("the waits are short and jittered", () => {
  assert.equal(retryDelay(1, () => 0), 50);
  assert.equal(retryDelay(1, () => 0.999), 100);
  assert.equal(retryDelay(2, () => 0), 100);
  assert.ok(retryDelay(10, () => 0.999) <= 1000);
});
