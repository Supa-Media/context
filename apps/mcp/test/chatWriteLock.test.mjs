// A chat's write lock in the chat's Tex store (Dev2, 2026-11-13, one turn per text): a changing tool call takes the
// lock for that one call (`texStore/writeLock.js`), and the store's wire answers lock calls only for a store that
// has locks.
//
// Sabotage (temporary local edits, reverted):
//  - `give` without the holder check: "only its holder gives it back" fails;
//  - `take` never answering `claimed`: "a job's page is its own" fails;
//  - the wire answering a lock call for a store with no locks: "a store without locks" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import { CLAIM_MS, LOCK_LEASE_MS, writeLocks } from "../src/texStore/writeLock.js";
import { serveTexStore } from "../src/texStore/wire.js";

test("only its holder gives it back, and a lease outlived holds nothing", () => {
  let clock = 0;
  const locks = writeLocks(() => clock);
  assert.equal(locks.take({ turn: "a", tool: "write" }).ok, true);
  locks.give({ turn: "b" });
  assert.equal(locks.take({ turn: "b", tool: "write" }).ok, false);
  clock += LOCK_LEASE_MS;
  assert.equal(locks.take({ turn: "b", tool: "write" }).ok, true);
});

test("a job's page is its own until its claim runs out or it has ended", () => {
  let clock = 0;
  const locks = writeLocks(() => clock);
  const job = { id: "job-1", title: "Rota page", claims: true };
  const by = (turn, call = {}) => {
    const taken = locks.take({ turn, tool: "write_note", pages: ["|website/"], ...call });
    locks.give({ turn });
    return taken;
  };
  assert.equal(by("a", { job }).ok, true);
  assert.deepEqual(by("b"), { ok: false, claimed: "Rota page" });
  assert.deepEqual(by("b", { job: { id: "job-2", title: "Other", claims: true } }), { ok: false, claimed: "Rota page" });
  assert.equal(by("b", { pages: ["|plans/x.md"] }).ok, true);
  assert.equal(by("b", { pages: undefined }).ok, true); // a Tex that sends no pages is served as before
  assert.equal(by("a2", { job: { id: "job-1" } }).ok, true);
  clock += CLAIM_MS;
  assert.equal(by("b").ok, true); // and a turn's own write claims nothing
  assert.equal(by("a", { job }).ok, true);
  assert.equal(by("b", { ended: ["job-1"] }).ok, true);
  assert.equal(by("a", { job }).ok, true);
  locks.give({ turn: "c", ended: ["job-1"] }); // its report's turn, before anyone else writes
  assert.equal(by("b", { job: { id: "job-2", title: "Next", claims: true } }).ok, true);
});

test("a store without locks (a person's) answers 400 to a lock call", async () => {
  const response = await serveTexStore({}, new Request("https://tex-store.internal/write_lock", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "write_lock", turn: "a" })) } }));
  assert.equal(response.status, 400);
});
