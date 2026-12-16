// SUPA-236 position approvals on the real workspace store: the acceptance fixture `supa236-handover.json` runs
// through `workspaceStore/positionReviews.js` and the Step 0 obligations (`orgCoreStoreAdapter.mjs`), the same
// fixture `orgCoreAcceptance.test.mjs` runs against the reference model. Then the edges the fixture leaves out.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { runFixture } from "./orgCoreHarness.mjs";
import { createStoreAdapter, sqlite } from "./orgCoreStoreAdapter.mjs";
import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { obligations } from "../src/workspaceStore/obligations.js";
import { positionReviews } from "../src/workspaceStore/positionReviews.js";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/org-core/supa236-handover.json", import.meta.url), "utf8"));

test("SUPA-236: the real store passes supa236-handover on every client", () => {
  assert.deepEqual(runFixture(fixture, createStoreAdapter()), []);
});

// Invented positions and names only.
const seat = (id, kind, actor, parent = null, aliases) => ({ id, kind, actor, parent, areas: [], path: `organization/positions/${id}/about.md`, ...(aliases ? { aliases } : {}) });
function world(links = []) {
  const sql = sqlite();
  workspaceDecisionLedger(sql).create("chart", {
    mailSeats: [seat("pos-1", "human", "user-a"), seat("pos-2", "bot", "bot-b", "pos-1", ["builder"]), seat("pos-3", "bot", "bot-c", "pos-1"), seat("pos-4", "bot", "bot-d", "pos-1")],
    links,
  });
  return { sql, reviews: positionReviews(sql), owed: obligations(sql) };
}

test("a slug alias reaches the same position, and the stored requirement is its permanent id", () => {
  const { reviews } = world();
  const asked = reviews.request({ actors: ["bot-d"], as: "pos-4", id: "rv-x", topic: "Plan", revision: 1, require: [{ position: "builder" }], at: 10 });
  assert.deepEqual(asked.owed, ["pos-2"]);
  assert.equal(reviews.vote({ actors: ["bot-b"], as: "builder", id: "rv-x", revision: 1, outcome: "approve", at: 11 }).status, "approved");
  assert.deepEqual(reviews.view({ actors: ["bot-d"], id: "rv-x", at: 12 }).signers, ["bot-b for pos-2"]);
});

test("only someone in the review may read it, and a stranger learns nothing", () => {
  const { reviews } = world();
  reviews.request({ actors: ["bot-d"], as: "pos-4", id: "rv-x", topic: "Secret plan", revision: 1, require: [{ position: "pos-2" }], at: 10 });
  const seen = reviews.view({ actors: ["bot-c"], id: "rv-x", at: 11 });
  assert.deepEqual(seen, { ok: false, error: "access" });
  assert.deepEqual(reviews.inbox({ actors: ["bot-c"], as: "pos-2", at: 11 }), { ok: false, error: "access" });
  assert.equal(reviews.inbox({ actors: ["bot-c"], as: "pos-3", at: 11 }).count, 0);
});

test("a request needs someone acting for the requester, and the same id twice is refused", () => {
  const { reviews } = world();
  assert.equal(reviews.request({ actors: ["bot-c"], as: "pos-4", id: "rv-x", topic: "T", revision: 1, require: [{ position: "pos-2" }], at: 10 }).error, "access");
  assert.equal(reviews.request({ actors: ["bot-d"], as: "pos-4", id: "rv-x", topic: "T", revision: 1, require: [{ position: "pos-9" }], at: 10 }).error, "bad-call");
  assert.equal(reviews.request({ actors: ["bot-d"], as: "pos-4", id: "rv-x", topic: "T", revision: 1, require: [{ position: "pos-2" }], at: 10 }).ok, true);
  assert.equal(reviews.request({ actors: ["bot-d"], as: "pos-4", id: "rv-x", topic: "T", revision: 1, require: [{ position: "pos-2" }], at: 11 }).error, "duplicate");
});

test("a decline ends the review, clears what was owed and keeps holds", () => {
  const { reviews } = world();
  reviews.request({ actors: ["bot-d"], as: "pos-4", id: "rv-x", topic: "T", revision: 1, require: [{ position: "pos-2" }, { position: "pos-3" }], holds: ["legal"], at: 10 });
  const out = reviews.vote({ actors: ["bot-b"], as: "pos-2", id: "rv-x", revision: 1, outcome: "decline", at: 11 });
  assert.deepEqual([out.status, out.holds], ["declined", ["legal"]]);
  assert.equal(reviews.inbox({ actors: ["bot-c"], as: "pos-3", at: 12 }).count, 0);
  assert.equal(reviews.vote({ actors: ["bot-c"], as: "pos-3", id: "rv-x", revision: 1, outcome: "approve", at: 12 }).error, "stale");
  assert.equal(reviews.revise({ actors: ["bot-d"], id: "rv-x", revision: 2, at: 13 }).error, "stale");
});

test("a retry key used by someone else returns nothing of the first vote", () => {
  const { reviews } = world();
  reviews.request({ actors: ["bot-d"], as: "pos-4", id: "rv-x", topic: "T", revision: 1, require: [{ any: ["pos-2", "pos-3"] }, { position: "pos-3" }], at: 10 });
  const first = reviews.vote({ actors: ["bot-b"], as: "pos-2", id: "rv-x", revision: 1, outcome: "approve", key: "k", at: 11 });
  assert.equal(first.ok, true);
  assert.deepEqual(reviews.vote({ actors: ["bot-c"], as: "pos-3", id: "rv-x", revision: 1, outcome: "approve", key: "k", at: 12 }), { ok: false, error: "duplicate" });
});

test("an assistant power that lapses stops the assistant's next vote", () => {
  const link = { from: "pos-3", to: "pos-1", powers: ["personal"], grantedBy: "pos-1", expiresAt: 100 };
  const { reviews } = world([link]);
  reviews.request({ actors: ["bot-d"], as: "pos-4", id: "rv-x", topic: "T", revision: 1, require: [{ person: "pos-1" }], at: 10 });
  assert.equal(reviews.vote({ actors: ["bot-c"], as: "pos-1", under: "personal", id: "rv-x", revision: 1, outcome: "approve", at: 150 }).error, "access");
  assert.equal(reviews.vote({ actors: ["bot-c"], as: "pos-1", under: "personal", id: "rv-x", revision: 1, outcome: "approve", at: 50 }).status, "approved");
});

test("review receipts clear only by a decision, and a decision kind clears no mail", () => {
  const owed = obligations(sqlite());
  owed.open({ source: "review", noteId: "rv-x", thread: "req-0", position: "pos-2", owedBy: "pos-2", at: 1 });
  owed.open({ source: "mail", noteId: "n", thread: "t", owedBy: "bot-b", at: 1 });
  for (const kind of ["reply", "close", "resolve"]) assert.deepEqual(owed.receipt({ source: "review", noteId: "rv-x", thread: "req-0", by: "pos-2", kind, at: 2 }), []);
  assert.deepEqual(owed.receipt({ source: "mail", noteId: "n", thread: "t", by: "bot-b", kind: "decide", at: 2 }), []);
  assert.deepEqual(owed.receipt({ source: "review", noteId: "rv-x", thread: "req-0", by: "pos-3", kind: "decide", at: 2 }), []);
  assert.equal(owed.receipt({ source: "review", noteId: "rv-x", thread: "req-0", by: "pos-2", kind: "decide", at: 2 }).length, 1);
});

test("a held subtree keeps today's route: its vacancy is not worked by the manager", () => {
  const sql = sqlite();
  workspaceDecisionLedger(sql).create("chart", {
    mailSeats: [seat("pos-1", "human", "user-a"), seat("pos-2", "bot", "bot-b", "pos-1", ["growth"]), seat("pos-3", "bot", null, "pos-2"), seat("pos-4", "bot", "bot-d", "pos-1")],
    links: [],
  });
  const held = positionReviews(sql, { hold: ["growth"] });
  assert.deepEqual(held.request({ actors: ["bot-d"], as: "pos-4", id: "rv-h", topic: "T", revision: 1, require: [{ position: "pos-3" }], at: 1 }).owed, [null]);
  assert.equal(held.vote({ actors: ["bot-b"], as: "pos-2", id: "rv-h", revision: 1, outcome: "approve", at: 2 }).error, "not-eligible");
  assert.equal(held.inbox({ actors: ["bot-b"], as: "pos-2", at: 2 }).count, 0);
  // Not held, the same vacancy is the manager's.
  assert.equal(positionReviews(sql).inbox({ actors: ["bot-b"], as: "pos-2", at: 3 }).count, 1);
});

test("settling a review obligation by id still takes only a decision", () => {
  const owed = obligations(sqlite());
  const id = owed.open({ source: "review", noteId: "rv-x", thread: "req-0", position: "pos-2", owedBy: "pos-2", at: 1 });
  assert.equal(owed.settle(id, { by: "pos-2", kind: "reply", at: 2 }), null);
  assert.equal(owed.get(id).receipt, null);
  assert.ok(owed.settle(id, { by: "pos-2", kind: "decide", at: 3 }));
});
