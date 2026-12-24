// SUPA-236 timeout escalation on the real workspace store: a review asked under a policy goes, once a revision has
// waited the policy's escalate_after, to the nearest held human above the position working it. Invented names only.
import assert from "node:assert/strict";
import { test } from "node:test";

import { sqlite } from "./orgCoreStoreAdapter.mjs";
import { escalationOf, positionReviews, workerOf } from "../src/workspaceStore/positionReviews.js";
import { orgChart } from "../src/workspaceStore/orgChart.js";
import { seedChart } from "./orgSeats.mjs";

const seat = (id, kind, actor, parent = null) => ({ id, kind, actor, parent, areas: [], path: `organization/positions/${id}/about.md` });
// pos-1 (human) heads pos-5 (bot), which heads pos-2 and pos-4; pos-3 is a human under pos-1 with pos-6 (bot) below.
function world({ links = [], hold = [], seats } = {}) {
  const sql = sqlite();
  seedChart(sql, {
    mailSeats: seats ?? [
      seat("pos-1", "human", "user-a"), seat("pos-5", "bot", "bot-e", "pos-1"),
      seat("pos-2", "bot", "bot-b", "pos-5"), seat("pos-4", "bot", "bot-d", "pos-5"),
      seat("pos-3", "human", "user-c", "pos-1"), seat("pos-6", "bot", "bot-f", "pos-3"),
    ],
    links,
  });
  return { sql, reviews: positionReviews(sql, { hold }) };
}
const HOUR = 3_600_000;
const ask = (reviews, fields = {}) =>
  reviews.request({ actors: ["bot-d"], as: "pos-4", id: "rv-t", topic: "Plan", revision: 1, require: [{ position: "pos-2" }], policy: "company/routine_change", escalateAfterMs: HOUR, at: 0, ...fields });

test("escalation skips bot managers to the nearest held human, and never to the requester", () => {
  const { sql } = world();
  const chart = orgChart(sql);
  assert.equal(workerOf(chart, "pos-2"), "pos-2");
  assert.equal(escalationOf(chart, "pos-2"), "pos-1");
  assert.equal(escalationOf(chart, "pos-6"), "pos-3");
  assert.equal(escalationOf(chart, "pos-6", [], "pos-3"), "pos-1");
  assert.equal(escalationOf(chart, "pos-2", [], "pos-1"), null);
  assert.equal(escalationOf(chart, "pos-9"), null);
});

test("before the timeout nothing moves; after it the human above sees it and may decide it", () => {
  const { reviews, sql } = world();
  const asked = ask(reviews);
  assert.deepEqual([asked.ok, asked.owed, asked.escalatesAt], [true, ["pos-2"], HOUR]);
  assert.equal(reviews.inbox({ actors: ["user-a"], as: "pos-1", at: HOUR - 1 }).count, 0);
  assert.equal(reviews.vote({ actors: ["user-a"], as: "pos-1", id: "rv-t", revision: 1, outcome: "approve", at: HOUR - 1 }).error, "not-eligible");
  assert.deepEqual(reviews.view({ actors: ["user-a"], id: "rv-t", at: HOUR - 1 }), { ok: false, error: "access" });
  // Due: the original worker keeps it, and the human above has it too, marked escalated.
  assert.equal(reviews.inbox({ actors: ["bot-b"], as: "pos-2", at: HOUR }).count, 1);
  const lifted = reviews.inbox({ actors: ["user-a"], as: "pos-1", at: HOUR });
  assert.deepEqual(lifted.items.map((i) => [i.review, i.escalated]), [["rv-t", true]]);
  // The bot manager in between is not a stop on the way.
  assert.equal(reviews.inbox({ actors: ["bot-e"], as: "pos-5", at: HOUR }).count, 0);
  const seen = reviews.view({ actors: ["user-a"], id: "rv-t", at: HOUR });
  assert.deepEqual([seen.policy, seen.escalatesAt, seen.escalated, seen.status], ["company/routine_change", HOUR, ["pos-1"], "pending"]);
  // Waiting approves nothing: the review is still pending until someone decides.
  const voted = reviews.vote({ actors: ["user-a"], as: "pos-1", id: "rv-t", revision: 1, outcome: "approve", at: HOUR + 1 });
  assert.equal(voted.status, "approved");
  assert.deepEqual(reviews.view({ actors: ["bot-d"], id: "rv-t", at: HOUR + 2 }).signers, ["user-a for pos-1"]);
  const record = reviews.read("rv-t").record;
  assert.equal(record.signatures[0].via, "escalation");
  assert.equal(reviews.inbox({ actors: ["bot-b"], as: "pos-2", at: HOUR + 2 }).count, 0);
  assert.equal(reviews.inbox({ actors: ["user-a"], as: "pos-1", at: HOUR + 2 }).count, 0);
  const open = sql.exec("SELECT thread FROM ws_obligations WHERE note_id = 'rv-t' AND receipt IS NULL").toArray();
  assert.deepEqual(open, []);
});

test("the original worker can still decide after the timeout", () => {
  const { reviews } = world();
  ask(reviews);
  assert.equal(reviews.vote({ actors: ["bot-b"], as: "pos-2", id: "rv-t", revision: 1, outcome: "approve", at: 2 * HOUR }).status, "approved");
  assert.equal(reviews.vote({ actors: ["user-a"], as: "pos-1", id: "rv-t", revision: 1, outcome: "approve", at: 2 * HOUR }).error, "stale");
});

test("a request under no policy never escalates", () => {
  const { reviews } = world();
  assert.equal(ask(reviews, { policy: null, escalateAfterMs: null }).escalatesAt, undefined);
  assert.equal(reviews.inbox({ actors: ["user-a"], as: "pos-1", at: 1e12 }).count, 0);
  assert.equal(reviews.vote({ actors: ["user-a"], as: "pos-1", id: "rv-t", revision: 1, outcome: "approve", at: 1e12 }).error, "not-eligible");
  assert.equal(reviews.view({ actors: ["bot-d"], id: "rv-t", at: 1e12 }).policy, undefined);
});

test("a new revision restarts the clock", () => {
  const { reviews } = world();
  ask(reviews);
  assert.equal(reviews.vote({ actors: ["bot-b"], as: "pos-2", id: "rv-t", revision: 1, outcome: "changes", at: 10 }).status, "changes-requested");
  // Asking for changes stops the clock: nothing is pending, so nothing escalates.
  assert.equal(reviews.inbox({ actors: ["user-a"], as: "pos-1", at: 5 * HOUR }).count, 0);
  assert.equal(reviews.revise({ actors: ["bot-d"], id: "rv-t", revision: 2, at: 5 * HOUR }).ok, true);
  assert.equal(reviews.inbox({ actors: ["user-a"], as: "pos-1", at: 6 * HOUR - 1 }).count, 0);
  assert.equal(reviews.view({ actors: ["bot-d"], id: "rv-t", at: 5 * HOUR }).escalatesAt, 6 * HOUR);
  assert.equal(reviews.inbox({ actors: ["user-a"], as: "pos-1", at: 6 * HOUR }).count, 1);
});

test("a personal sign-off never escalates, and an assistant cannot take an escalation", () => {
  const link = { from: "pos-6", to: "pos-1", powers: ["personal", "routine", "obligations"], grantedBy: "pos-1" };
  const { reviews } = world({ links: [link] });
  ask(reviews, { require: [{ person: "pos-3" }, { position: "pos-2" }] });
  const lifted = reviews.inbox({ actors: ["user-a"], as: "pos-1", at: HOUR });
  assert.deepEqual(lifted.items.map((i) => i.review), ["rv-t"]);
  assert.equal(reviews.read("rv-t").record.requirements[0].person, "user-c");
  assert.deepEqual(reviews.view({ actors: ["user-a"], id: "rv-t", at: HOUR }).escalated, ["pos-1"]);
  // pos-6 assists pos-1 under every power, yet an escalated requirement is decided only by the holder itself.
  for (const under of ["routine", "personal"])
    assert.equal(reviews.vote({ actors: ["bot-f"], as: "pos-1", under, id: "rv-t", revision: 1, outcome: "approve", at: HOUR }).error, "not-eligible");
  assert.equal(reviews.vote({ actors: ["user-a"], as: "pos-1", id: "rv-t", revision: 1, outcome: "approve", at: HOUR }).status, "pending");
  assert.equal(reviews.vote({ actors: ["user-a"], as: "pos-1", id: "rv-t", revision: 1, outcome: "approve", at: HOUR }).error, "not-eligible");
});

test("a held route keeps today's route: it does not escalate", () => {
  const { reviews } = world({ hold: ["pos-5"] });
  ask(reviews);
  assert.equal(reviews.inbox({ actors: ["user-a"], as: "pos-1", at: 2 * HOUR }).count, 0);
});

test("a policy and its timeout come together, or the request is refused", () => {
  const { reviews } = world();
  assert.equal(ask(reviews, { escalateAfterMs: null }).error, "bad-call");
  assert.equal(ask(reviews, { policy: null }).error, "bad-call");
  assert.equal(ask(reviews, { escalateAfterMs: 0 }).error, "bad-call");
  assert.equal(ask(reviews, { escalateAfterMs: 1.5 }).error, "bad-call");
  assert.equal(ask(reviews, { policy: "" }).error, "bad-call");
});
