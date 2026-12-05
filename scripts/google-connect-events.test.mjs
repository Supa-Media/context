import assert from "node:assert/strict";
import { test } from "node:test";
import { eventLine } from "./google-connect-events.mjs";

test("keeps the time, event and reason words, and drops ids and anything else", () => {
  const line = `12/1/2026, 5:30:01 PM [CONVEX M(functions/googleConnect:consumeGoogleAttemptAndExchange)] [LOG] '{"event":"google.connect_refused","reason":"completion_mismatch","workspaceId":"jd7example"}'`;
  assert.equal(eventLine(line), "12/1/2026, 5:30:01 PM event=google.connect_refused reason=completion_mismatch");
});

test("other lines, and a value that is not a plain word, are not printed", () => {
  assert.equal(eventLine(`5:30:01 PM [LOG] '{"event":"storage.x"}'`), null);
  assert.equal(eventLine("no json here"), null);
  assert.equal(eventLine(`[LOG] '{"event":"google.connect_refused","reason":"a@b.example"}'`), "event=google.connect_refused");
});
