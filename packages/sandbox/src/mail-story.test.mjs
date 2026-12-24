/** What a run of the story says about itself: a missing part is not a failure, and a slow time is named. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NotBuilt, pressTime, until } from "./mail-story-hands.mjs";
import { BUDGET, play, report } from "./mail-story.mjs";
import { STEPS } from "./mail-story-steps.mjs";

const step = (run) => ({ name: "A step", run });

test("a step passes, fails with what went wrong, or waits for a part that isn't built", async () => {
  assert.deepEqual({ ...(await play(step(async () => "all three"), {})), ms: 0 }, { name: "A step", state: "PASS", words: "all three", ms: 0 });
  const failed = await play(step(async () => { throw new Error("it is still in Asks\nand more"); }), {});
  assert.deepEqual([failed.state, failed.words], ["FAIL", "it is still in Asks"]);
  const waits = await play(step(async () => { throw new NotBuilt("there is no Undo"); }), {});
  assert.deepEqual([waits.state, waits.words], ["WAIT", "there is no Undo"]);
});

test("the report names each time over its budget and counts the steps", () => {
  const lines = report([{ state: "PASS" }, { state: "FAIL" }, { state: "WAIT" }, { state: "PASS" }], { "close 15 asks": BUDGET["close 15 asks"] + 1, "open a chat": BUDGET["open a chat"], "something else": 90_000 });
  assert.match(lines[0], /^SLOW close 15 asks/);
  assert.match(lines[1], /^TIME open a chat/);
  assert.match(lines[2], /^TIME something else: 90\.0 s$/);
  assert.equal(lines.at(-1), "2 passed, 1 failed, 1 not built yet.");
});

test("every step has its own name, so --only can pick one", () => {
  assert.equal(new Set(STEPS.map((each) => each.name)).size, STEPS.length);
});

test("a wait ends with nothing, or with why its read kept failing", async () => {
  assert.equal(await until(async () => null, 20, 5), null);
  await assert.rejects(until(async () => { throw new Error("it answered 429"); }, 20, 5), /429/);
});

/** A page whose press lands late, whose rows come 40 ms after it, and whose server answers 120 ms after it. */
function slowPage(t) {
  const heard = new Map();
  let rows = false;
  let answer;
  const answered = new Promise((done) => (answer = done));
  const names = { window: {}, document: { querySelector: () => (rows ? {} : null) }, addEventListener: (kind, act) => heard.set(kind, act), removeEventListener: (kind) => heard.delete(kind), requestAnimationFrame: (act) => setTimeout(act, 5) };
  for (const [name, value] of Object.entries(names)) {
    const had = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => (had === undefined ? delete globalThis[name] : Object.defineProperty(globalThis, name, had)));
  }
  return {
    evaluate: async (act, given) => act(given),
    waitForResponse: () => answered,
    press: async () => {
      await new Promise((done) => setTimeout(done, 400));
      heard.get("pointerdown")({ type: "pointerdown", timeStamp: performance.now() });
      setTimeout(() => (rows = true), 40);
      setTimeout(answer, 120);
    },
  };
}

test("a press is timed from the press, not from the wait before it, and the server apart", async (t) => {
  const page = slowPage(t);
  const { shown, server } = await pressTime(page, page.press, { shows: "row", kept: "words" });
  assert.ok(shown >= 35 && shown < 300, `shown after ${shown} ms`);
  assert.ok(server >= 110 && server < 380, `server after ${server} ms`);
  assert.ok(server > shown);
});
