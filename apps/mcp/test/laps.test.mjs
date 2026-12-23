// What fails if this is undone: Agent Mail's answers stop saying which part of the gateway was slow, or say more than
// fixed names and milliseconds.
import test from "node:test";
import assert from "node:assert/strict";
import { startLaps, timed } from "../src/live/laps.js";

test("each lap is the time since the last one, and one name said twice is added up", () => {
  let now = 100;
  const laps = startLaps(() => now);
  now = 130; laps.lap("session");
  now = 135; laps.lap("object");
  now = 140; laps.lap("object");
  assert.deepEqual(laps.parts(), { session: 30, object: 10 });
});

test("the answer keeps its status, body and headers, and is not opened to other origins' scripts", async () => {
  let now = 0;
  const laps = startLaps(() => now);
  now = 7; laps.lap("session");
  const out = timed(new Response("{}", { status: 503, headers: { "content-type": "application/json", "retry-after": "5" } }), laps);
  assert.equal(out.status, 503);
  assert.equal(out.headers.get("retry-after"), "5");
  assert.equal(out.headers.get("server-timing"), "session;dur=7");
  assert.equal(out.headers.get("access-control-expose-headers"), null);
  assert.equal(out.headers.get("timing-allow-origin"), null);
  assert.equal(await out.text(), "{}");
});
