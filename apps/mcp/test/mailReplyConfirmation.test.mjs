// SUPA-533. Run the app's actual reply route with a real note and send key, delaying only the two downstream calls.
// Putting the reader lookup back behind delivery fails the overlap assertion without depending on wall-clock speed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { handleMailAct } from "../src/live/mailActRoute.js";
import { actWorld, mailNote } from "./mailActWorld.mjs";

const path = "bots/nora/atlas/mail/nora.md";
async function setup({ from = "atlas", refuse = false } = {}) {
  const w = await actWorld();
  const id = await w.put(path, mailNote("Mail", [
    { at: new Date(Date.now() - 60_000).toISOString(), from, to: "everyone", text: "[topic: Launch] Ready?" },
  ]));
  const body = { reply: { thread: id + ":" + w.lines(path)[0].thread, text: "Yes.", key: "reply-test" } };
  const calls = [];
  const receipts = [];
  const send = (deliver, readers) => w.called("nora", body, async (request, store, session) => {
    if (refuse) store.put = async () => { throw new Error("storage unavailable"); };
    const key = store.objectMail.key;
    store.objectMail.key = async (note, fields) => {
      if (fields.answer) {
        calls.push("receipt");
        receipts.push(fields.answer);
      }
      return key(note, fields);
    };
    store.mail.deliver = async (line) => {
      calls.push("deliver:" + line.to);
      return deliver();
    };
    store.objectMail.readers = async (note, names) => {
      calls.push("readers:" + note + ":" + names.join(","));
      return readers();
    };
    const result = await handleMailAct(request, store, session);
    calls.push("response");
    return result.json();
  });
  return { w, send, calls, receipts };
}

for (const first of ["deliver", "readers"]) {
  test("a reply waits for both calls before recording success when " + first + " finishes first", async () => {
    const { w, send, calls, receipts } = await setup();
    const delivery = Promise.withResolvers();
    const lookup = Promise.withResolvers();
    const started = Promise.withResolvers();
    const result = send(() => {
      started.resolve();
      return delivery.promise;
    }, () => lookup.promise);
    await Promise.race([started.promise, result]);
    await nextTurn();
    try {
      assert.equal(w.lines(path).length, 2);
      assert.deepEqual(calls, ["deliver:atlas", "readers:" + path + ":atlas"]);
      if (first === "deliver") delivery.resolve(["atlas"]);
      else lookup.resolve(null);
      await nextTurn();
      assert.deepEqual(calls, ["deliver:atlas", "readers:" + path + ":atlas"]);
    } finally {
      delivery.resolve(["atlas"]);
      lookup.resolve(null);
    }
    const sent = await result;
    assert.equal(sent.ok, true);
    assert.match(receipts[0], /delivered at once to atlas/);
    assert.match(receipts[0], /mail told: atlas/);
    assert.deepEqual(calls, ["deliver:atlas", "readers:" + path + ":atlas", "receipt", "response"]);
    assert.deepEqual(await send(), sent);
    assert.equal(w.lines(path).length, 2);
    assert.deepEqual(calls, ["deliver:atlas", "readers:" + path + ":atlas", "receipt", "response", "response"]);
  });
}

test("failed delivery and reader lookup leave a saved reply safe to retry", async () => {
  const { w, send, calls, receipts } = await setup();
  const fail = async () => { throw new Error("offline"); };
  const sent = await send(fail, fail);
  assert.equal(sent.ok, true);
  assert.doesNotMatch(receipts[0], /delivered at once/);
  assert.match(receipts[0], /mail told: atlas/);
  assert.deepEqual(await send(), sent);
  assert.equal(w.lines(path).length, 2);
  assert.deepEqual(calls, ["deliver:atlas", "readers:" + path + ":atlas", "receipt", "response", "response"]);
});

test("an unsuccessful Tex wake never reports Tex as a reader", async () => {
  const { send, calls, receipts } = await setup({ from: "tex" });
  const sent = await send(async () => [], async () => null);
  assert.equal(sent.ok, true);
  assert.deepEqual(calls, ["deliver:tex", "receipt", "response"]);
  assert.match(receipts[0], /NOTHING STARTED TEX/);
});

test("a failed save starts neither delivery nor the reader lookup", async () => {
  const { w, send, calls } = await setup({ refuse: true });
  const result = await send(async () => ["atlas"], async () => null);
  assert.equal(typeof result.problem, "string");
  assert.deepEqual(calls, ["response"]);
  assert.equal(w.lines(path).length, 1);
});

for (const failed of ["delivery", "lookup"]) {
  test("a rejected " + failed + " still waits for the other call before confirmation", async () => {
    const { send, calls, receipts } = await setup();
    const stalled = Promise.withResolvers();
    const started = Promise.withResolvers();
    const wait = () => {
      started.resolve();
      return stalled.promise;
    };
    const fail = async () => { throw new Error("offline"); };
    const sent = failed === "delivery" ? send(fail, wait) : send(wait, fail);
    await Promise.race([started.promise, sent]);
    await nextTurn();
    try {
      assert.deepEqual(calls, ["deliver:atlas", "readers:" + path + ":atlas"]);
      assert.equal(receipts.length, 0);
    } finally {
      stalled.resolve(failed === "delivery" ? null : ["atlas"]);
    }
    assert.equal((await sent).ok, true);
    assert.equal(receipts[0].includes("delivered at once"), failed !== "delivery");
  });
}
