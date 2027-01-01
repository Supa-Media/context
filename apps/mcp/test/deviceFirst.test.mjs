/** The device's answer first, the server's after (`packages/sdk/deviceFirst.js`). The server always has the last word. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { deviceFirst } from "../../../packages/sdk/deviceFirst.js";

const later = () => { let give; let fail; const promise = new Promise((yes, no) => { give = yes; fail = no; }); return { promise, give, fail }; };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function run(more = {}) {
  const device = later();
  const server = later();
  const seen = [];
  const stop = new AbortController();
  const answer = deviceFirst({
    device: () => device.promise, server: () => server.promise, signal: stop.signal,
    show: (page) => seen.push(page), drop: () => seen.push("dropped"), refused: (error) => error.message === "refused", ...more,
  }).then((page) => ({ page }), (error) => ({ error: error.message }));
  return { device, server, seen, stop, answer };
}

test("the device's answer is shown while the server is asked, and the caller gets the server's", async () => {
  const { device, server, seen, answer } = run();
  device.give("here");
  await settle();
  assert.deepEqual(seen, ["here"]);
  server.give("there");
  assert.deepEqual(await answer, { page: "there" });
  assert.deepEqual(seen, ["here"]);
});

test("the server is asked at once, not after the device", async () => {
  let asked = false;
  run({ server: async () => { asked = true; return "there"; } });
  await settle();
  assert.equal(asked, true);
});

test("a device slower than the server shows nothing old over the new", async () => {
  const { device, server, seen, answer } = run();
  server.give("there");
  await answer;
  device.give("here");
  await settle();
  assert.deepEqual(seen, []);
});

test("offline, or a server that fails: what was shown stays and the caller hears", async () => {
  const { device, server, seen, answer } = run();
  device.give("here");
  await settle();
  server.fail(new Error("unreached"));
  assert.deepEqual(await answer, { error: "unreached" });
  assert.deepEqual(seen, ["here"]);
});

// Sabotage: keep what was shown after a refusal and a person who lost access goes on reading.
test("a refusal takes away what was shown, and a late device answer doesn't bring it back", async () => {
  for (const first of [true, false]) {
    const { device, server, seen, answer } = run();
    if (first) device.give("here");
    await settle();
    server.fail(new Error("refused"));
    assert.deepEqual(await answer, { error: "refused" });
    if (!first) device.give("here");
    await settle();
    assert.equal(seen.at(-1), "dropped");
  }
});

test("a device with no answer, or one that fails, is no trouble", async () => {
  for (const device of [() => null, async () => null, () => { throw new Error("disk"); }, async () => { throw new Error("disk"); }]) {
    const { server, seen, answer } = run({ device });
    await settle();
    server.give("there");
    assert.deepEqual([await answer, seen], [{ page: "there" }, []]);
  }
});

test("a server that fails before answering at all is an ordinary failure", async () => {
  const { answer } = run({ server: () => { throw new Error("no grant"); } });
  assert.deepEqual(await answer, { error: "no grant" });
});

test("a page that was left is shown nothing", async () => {
  const { device, seen, stop } = run();
  stop.abort();
  device.give("here");
  await settle();
  assert.deepEqual(seen, []);
});

// Sabotage: count any failure as an answer and a phone whose line fails at once never shows the copy it has.
test("a server that can't be reached doesn't stop a slower device answer", async () => {
  const { device, server, seen, answer } = run();
  server.fail(new Error("unreached"));
  assert.deepEqual(await answer, { error: "unreached" });
  device.give("here");
  await settle();
  assert.deepEqual(seen, ["here"]);
});
