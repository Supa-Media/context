/**
 * What a caller is told when no turn at heavy work came in time (`src/http/turns.js`): a tool call a sentence, a batch
 * of note reads a 429 the app tries again. The reads that hold the turns here never end, and the clock is the test's.
 *
 * Sabotage record (temporary local edits, reverted): the `null` line taken out of `session.js`, and the `??` out of
 * `noteReadManyRoute.js`, each fail their case.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";

import { handleNoteReadMany, READ_MANY_IN_FLIGHT, readManyInFlight } from "../src/live/noteReadManyRoute.js";
import { callToolForSession, HEAVY_READS_IN_FLIGHT, heavyReadsInFlight } from "../src/tools/session.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

const forever = () => new Promise(() => {});
const settle = async () => {
  for (let at = 0; at < 50; at += 1) await new Promise((resolve) => setImmediate(resolve));
};

/** Asks `limit` times and once more, lets `ms` pass, and answers what the last one was told. */
async function oneTooMany(ask, limit, counts, ms) {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.now() });
  try {
    for (let at = 0; at < limit; at += 1) void ask();
    await settle();
    assert.deepEqual(counts(), { running: limit, waiting: 0 });
    const last = ask();
    await settle();
    assert.deepEqual(counts(), { running: limit, waiting: 1 });
    for (let passed = 0; passed <= ms; passed += 40) {
      mock.timers.tick(40);
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.deepEqual(counts(), { running: limit, waiting: 0 });
    return await last;
  } finally {
    mock.timers.reset();
  }
}

test("a heavy tool call that got no turn in 30 seconds says Context is busy", async () => {
  const rules = { etag: "rows-v1", accessVersion: 1, folders: [], notes: [] };
  const store = withPrivacyAuthority(withServedTree({ list: forever, get: forever, head: forever }), { rules });
  const search = () => callToolForSession({ name: "search_notes", arguments: { query: "kiln" } }, store, { scope: "private", workspaceId: "ws-own" });
  const answer = await oneTooMany(search, HEAVY_READS_IN_FLIGHT, heavyReadsInFlight, 30_000);
  assert.equal(answer.isError, true);
  assert.match(answer.content[0].text, /busy right now/);
});

test("a batch of note reads that got no turn in 20 seconds is answered 429", async () => {
  const store = { get: forever, objectReading: { client: {}, home: "object", behind: false } };
  const body = JSON.stringify({ paths: ["1-projects/plan.md"] });
  const batch = () => handleNoteReadMany(new Request("https://gateway.test/files/read-many", { method: "POST", body }), store, { scope: "team", scopes: ["context:read"], grantedGroups: new Set() });
  const answer = await oneTooMany(batch, READ_MANY_IN_FLIGHT, readManyInFlight, 20_000);
  assert.equal(answer.status, 429);
  assert.deepEqual(await answer.json(), { error: "rate_limited" });
});
