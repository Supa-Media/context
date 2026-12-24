import assert from "node:assert/strict";
import { captureGatewayError } from "../src/observability/errorCapture.js";
import gateway from "../src/index.js";

/** What reaches PostHog about an unhandled gateway error, and what never does (SUPA-256). Fixture values are made up. */
const SECRET = "Fictional private note title";
const realFetch = globalThis.fetch;
const sent = [];
globalThis.fetch = async (url, init) => { sent.push({ url: String(url), body: JSON.parse(init.body) }); return new Response("ok"); };
const pending = [];
const ctx = { waitUntil: (promise) => pending.push(promise) };
const hadHook = Object.hasOwn(Error, "prepareStackTrace");
const on = { POSTHOG_PROJECT_TOKEN: "phc_fixture" };

try {
  captureGatewayError({}, ctx, "gateway", new Error(SECRET), 0);
  captureGatewayError({ POSTHOG_PROJECT_TOKEN: "nonsense" }, ctx, "gateway", new Error(SECRET), 0);
  captureGatewayError({ ...on, POSTHOG_ERRORS_ENABLED: "false" }, ctx, "gateway", new Error(SECRET), 0);
  assert.equal(sent.length, 0, "nothing is sent without a token, with a malformed one, or switched off");

  const error = new TypeError(SECRET);
  error.stack = SECRET;
  captureGatewayError(on, ctx, "gateway", error, 0);
  await Promise.all(pending);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "https://us.i.posthog.com/capture/");
  assert.equal(sent[0].body.event, "$exception");
  assert.deepEqual(sent[0].body.properties.$exception_list, [{ type: "TypeError", value: "[redacted]" }]);
  assert.ok(!JSON.stringify(sent).includes(SECRET), "neither the message nor the stack leaves");

  for (let at = 1; at < 60_000; at += 1_000) captureGatewayError(on, ctx, "gateway", new TypeError(SECRET), at);
  assert.equal(sent.length, 1, "an outage sends one event a minute per class and door");
  captureGatewayError(on, ctx, "gateway", new RangeError(SECRET), 2);
  captureGatewayError(on, ctx, "tex-mcp", new TypeError(SECRET), 2);
  captureGatewayError(on, ctx, "gateway", new TypeError(SECRET), 60_000);
  assert.equal(sent.length, 4);

  const named = new Error("x");
  named.name = SECRET;
  captureGatewayError(on, ctx, "named", named, 0);
  captureGatewayError(on, ctx, "thrown", { name: SECRET }, 0);
  captureGatewayError(on, ctx, "hostile", new Proxy(new Error("x"), { get() { throw new Error(SECRET); } }), 0);
  assert.ok(sent.slice(4).every((item) => item.body.properties.$exception_list[0].type === "Error"));
  assert.ok(!JSON.stringify(sent).includes(SECRET));
  assert.doesNotThrow(() => captureGatewayError(on, undefined, "no-ctx", new Error("x")));

  // Where it was thrown leaves too, once the deploy has said which lines are ours: four facts a frame, never a word.
  const ID = "01234567-89ab-cdef-0123-456789abcdef";
  const mapped = { ...on, ERROR_SOURCE_MAP: `errorCapture.test.mjs/${ID}/1-9999` };
  const caught = (run) => { try { run(); } catch (thrown) { return thrown; } };
  const framesOf = (source, thrown, settings = mapped) => {
    captureGatewayError(settings, ctx, source, thrown, 0);
    return sent.at(-1).body.properties.$exception_list[0].stacktrace?.frames;
  };
  // A message of several lines, one of them written as a frame of our own bundle.
  const LURE = `${SECRET}\n    at secretNoteTitle (errorCapture.test.mjs:77:7)\n${SECRET}`;
  function saveNote() { throw new TypeError(LURE); }
  const frames = framesOf("mapped", caught(saveNote));
  assert.equal(frames.at(-1).function, "saveNote", "the throwing frame is last");
  assert.ok(frames.at(-1).lineno > 0 && frames.at(-1).colno > 0);
  for (const frame of frames) {
    assert.deepEqual(Object.keys(frame).sort(), ["chunk_id", "colno", "filename", "function", "in_app", "lineno", "platform"]);
    assert.equal(frame.filename, "errorCapture.test.mjs", "the file's own name, never its path");
    assert.equal(frame.chunk_id, ID);
  }
  // The same error once something has made its stack a string: nothing is read out of that string.
  const read = caught(saveNote);
  assert.ok(read.stack.includes(LURE));
  assert.equal(framesOf("already-read", read), undefined);
  const written = new Error("x");
  written.stack = `Error: x\n    at secretNoteTitle (errorCapture.test.mjs:77:7)`;
  assert.equal(framesOf("written", written), undefined);
  // A function named after someone's words is not named; a line that is not ours is not sent.
  const worded = { [SECRET]: () => { throw new Error("x"); } };
  assert.equal(framesOf("worded", caught(worded[SECRET])).at(-1).function, "?");
  assert.equal(framesOf("not-ours", caught(saveNote), { ...on, ERROR_SOURCE_MAP: `errorCapture.test.mjs/${ID}/100000-100001` }), undefined);
  assert.equal(framesOf("other-file", caught(saveNote), { ...on, ERROR_SOURCE_MAP: `index.js/${ID}/1-9999` }), undefined);
  assert.equal(framesOf("malformed", caught(saveNote), { ...on, ERROR_SOURCE_MAP: SECRET }), undefined);
  assert.equal(Object.hasOwn(Error, "prepareStackTrace"), hadHook, "the hook is gone again");
  assert.ok(!/Fictional|secretNoteTitle/.test(JSON.stringify(sent)), "neither the message nor a frame it imitates leaves");
  assert.ok(!JSON.stringify(sent).includes(process.cwd()), "nor this machine's folders");

  // Through the gateway itself: the caller still gets the plain 500, and the door is named.
  const before = sent.length;
  const env = { ...on, get CONTROL_PLANE_URL() { throw new SyntaxError(SECRET); } };
  const answer = await gateway.fetch(new Request("https://gateway.example.test/mcp"), env, ctx);
  await Promise.all(pending);
  assert.equal(answer.status, 500);
  assert.deepEqual(await answer.json(), { error: "server_error" });
  assert.equal(sent.length, before + 1);
  assert.equal(sent.at(-1).body.properties.$exception_source, "gateway");
  assert.equal(sent.at(-1).body.properties.$exception_list[0].type, "SyntaxError");
  assert.ok(!JSON.stringify(sent).includes(SECRET));
  console.log("PASS  gateway errors reach PostHog as a class, a door and our own lines, nothing else");
} finally {
  globalThis.fetch = realFetch;
}
