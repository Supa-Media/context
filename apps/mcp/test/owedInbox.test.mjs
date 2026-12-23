/**
 * The unified inbox (`src/workspaceStore/owedList.js`, SUPA-226): what the reader owes and what the positions under
 * theirs owe, working or waiting, at the reader's clearance, and "On it" on one of their own.
 *
 * ## Sabotage record
 *
 * Dropping the `sees` check fails "a note the reader cannot open is left out". Offering "On it" on a team row fails
 * "team: ... never theirs to claim". Answering the reader's own id instead of "you" fails "yours: ..." and "a bound
 * bot's inbox". Dropping the overdue rank fails "overdue first". Paging from the start each time (`after` ignored) fails
 * "past 200, the rest come with next".
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";

import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { obligations, WORKING_IDLE_MS } from "../src/workspaceStore/obligations.js";
import { claimOwed, owedList, reach, serveOwed, OWED_OP } from "../src/workspaceStore/owedList.js";
import { DECISION_OPS } from "../src/workspaceStore/decisionLedger.js";
import { authoritySchema } from "../src/tools/schemas/projectAuthority.js";
import { readsProjectAuthority } from "../src/tools/projectAuthority.js";
import { validateArguments } from "../src/toolArguments.js";
import { seedChart } from "./orgSeats.mjs";

function sqlite() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(q, ...args) {
      const result = db.prepare(q).all(...args);
      return { toArray: () => result };
    },
  };
}

// Invented people, bots and positions only.
const NOW = Date.UTC(2026, 11, 16, 15, 0, 0);
const MIN = 60_000;
const ME = "acct-reader-01";
const OTHER = "acct-other-02";
const seat = (id, kind, actor, parent = null, extra = {}) => ({ id, kind, actor, parent, areas: ["ops"], path: `organization/positions/${id}.md`, ...extra });
const SEATS = [
  seat("pos-1", "human", ME, null, { title: "Chief" }),
  seat("pos-2", "bot", "planner", "pos-1", { title: "Planner", aliases: ["planner-seat"] }),
  seat("pos-3", "human", OTHER, "pos-2", { title: "Designer" }),
  seat("pos-4", "bot", "outsider", null, { title: "Elsewhere" }),
];
const PATHS = { "n-open": "areas/ops/mail/planner.md", "n-doc": "projects/plan.md", "n-secret": "private/secret.md", "n-out": "areas/out/mail.md" };
const sees = (path) => !path.startsWith("private/");
const pathOf = (id) => PATHS[id] ?? null;

function world() {
  const sql = sqlite();
  assert.equal(seedChart(sql, { mailSeats: SEATS, links: [] }).ok, true);
  return { sql, owed: obligations(sql) };
}
const list = (w, actors = [ME], now = NOW) => owedList(w.sql, { actors, sees, pathOf, now });

test("yours: owed by you, handled for you by your assistant, or owed by a position you hold", () => {
  const w = world();
  w.owed.open({ source: "mail", noteId: "n-open", thread: "t1", position: "pos-1", owedBy: ME, handledBy: "helper-bot", via: "assistant", power: "mail", at: NOW - 60 * MIN, due: NOW + 60 * MIN });
  w.owed.open({ source: "review", noteId: "n-doc", thread: "rv-1", owedBy: "pos-1", at: NOW - 30 * MIN });
  const answer = list(w);
  assert.deepEqual(answer.positions, ["pos-1"]);
  assert.equal(answer.yours.length, 2);
  const mail = answer.yours.find((item) => item.source === "mail");
  assert.equal(mail.owedBy, "you");
  assert.equal(mail.handledBy, "helper-bot");
  assert.equal(mail.via, "assistant");
  assert.equal(mail.power, "mail");
  assert.deepEqual(mail.position, { id: "pos-1", title: "Chief" });
  assert.equal(mail.path, "areas/ops/mail/planner.md");
  assert.equal(mail.mayClaim, true);
  const review = answer.yours.find((item) => item.source === "review");
  assert.deepEqual(review.position, { id: "pos-1", title: "Chief" });
  assert.equal(review.owedBy, "you", "a review owed by your position reads as yours");
  assert.deepEqual(answer.counts.yours, { open: 2, working: 0, waiting: 2, blocked: 0, overdue: 0 });
});

test("team: positions under yours, never theirs to claim, and nothing from outside your chain", () => {
  const w = world();
  w.owed.open({ source: "mail", noteId: "n-open", thread: "t2", position: "planner-seat", owedBy: "planner", at: NOW - 10 * MIN });
  w.owed.open({ source: "mail", noteId: "n-doc", thread: "t3", position: "pos-3", owedBy: OTHER, handledBy: "planner", via: "manager", power: "mail", at: NOW - 5 * MIN });
  w.owed.open({ source: "mail", noteId: "n-out", thread: "t4", position: "pos-4", owedBy: "outsider", at: NOW - 5 * MIN });
  const answer = list(w);
  assert.equal(answer.yours.length, 0);
  assert.deepEqual(answer.team.map((item) => item.position.id).sort(), ["pos-2", "pos-3"]);
  assert.ok(answer.team.every((item) => item.mayClaim === false));
  assert.equal(claimOwed(w.sql, { id: answer.team[0].id, actors: [ME], sees, pathOf, now: NOW }).error, "not-yours");
  assert.deepEqual(reach(SEATS, [ME]), { mine: new Set(["pos-1"]), team: new Set(["pos-2", "pos-3"]) });
});

test("a tag to a bot in a doc counts for the position the bot holds", () => {
  const w = world();
  w.owed.open({ source: "comment", noteId: "n-doc", thread: "c7", owedBy: "planner", at: NOW - 5 * MIN });
  const answer = list(w);
  assert.equal(answer.team.length, 1);
  assert.deepEqual(answer.team[0].position, { id: "pos-2", title: "Planner" });
  assert.equal(list(w, ["planner"]).yours.length, 1);
});

test("a person is never named by account id", () => {
  const w = world();
  w.owed.open({ source: "mail", noteId: "n-doc", thread: "t3", position: "pos-3", owedBy: OTHER, handledBy: "planner", via: "manager", power: "mail", at: NOW - 5 * MIN });
  const answer = list(w);
  assert.equal(answer.team[0].owedBy, null);
  assert.equal(answer.team[0].handledBy, "planner");
  assert.ok(!JSON.stringify(answer).includes(OTHER));
  assert.ok(!JSON.stringify(answer).includes(ME));
});

test("a note the reader cannot open is left out and counted nowhere", () => {
  const w = world();
  w.owed.open({ source: "mail", noteId: "n-secret", thread: "t9", position: "pos-1", owedBy: ME, at: NOW - 5 * MIN });
  const answer = list(w);
  assert.equal(answer.yours.length, 0);
  assert.deepEqual(answer.counts.yours, { open: 0, working: 0, waiting: 0, blocked: 0, overdue: 0 });
  const id = `ob-${w.sql.exec("SELECT rowid AS ref FROM ws_obligations").toArray()[0].ref}`;
  assert.deepEqual(claimOwed(w.sql, { id, actors: [ME], sees, pathOf, now: NOW }), { ok: false, error: "not-found" });
});

test("overdue first, then waiting, then working; a claim makes yours working and lapses after two idle hours", () => {
  const w = world();
  w.owed.open({ source: "mail", noteId: "n-open", thread: "a", position: "pos-1", owedBy: ME, at: NOW - 50 * MIN });
  w.owed.open({ source: "mail", noteId: "n-open", thread: "b", position: "pos-1", owedBy: ME, at: NOW - 40 * MIN, due: NOW - MIN });
  w.owed.open({ source: "mail", noteId: "n-open", thread: "c", position: "pos-1", owedBy: ME, at: NOW - 30 * MIN });
  const first = list(w);
  assert.deepEqual(first.yours.map((item) => item.thread), ["b", "a", "c"]);
  assert.equal(first.yours[0].overdue, true);
  const target = first.yours.find((item) => item.thread === "a");
  assert.deepEqual(claimOwed(w.sql, { id: target.id, actors: [ME], sees, pathOf, now: NOW }), { ok: true, claimed: true });
  const after = list(w);
  assert.deepEqual(after.yours.map((item) => item.thread), ["b", "c", "a"]);
  const claimed = after.yours.find((item) => item.thread === "a");
  assert.equal(claimed.state, "working");
  assert.equal(claimed.startedBy, "you");
  assert.equal(claimed.mayClaim, false);
  assert.deepEqual(after.counts.yours, { open: 3, working: 1, waiting: 2, blocked: 0, overdue: 1 });
  // Claiming again while it is live changes nothing; nothing was cleared.
  assert.deepEqual(claimOwed(w.sql, { id: target.id, actors: [ME], sees, pathOf, now: NOW + MIN }), { ok: true, claimed: false });
  assert.equal(w.sql.exec("SELECT receipt FROM ws_obligations WHERE thread = 'a'").toArray()[0].receipt, null);
  const later = list(w, [ME], NOW + WORKING_IDLE_MS + MIN);
  assert.equal(later.yours.find((item) => item.thread === "a").state, "waiting");
});

test("a bound bot's inbox is what it owes or handles", () => {
  const w = world();
  w.owed.open({ source: "comment", noteId: "n-doc", thread: "c1", owedBy: "helper-bot", at: NOW - 5 * MIN });
  w.owed.open({ source: "mail", noteId: "n-open", thread: "t1", position: "pos-1", owedBy: ME, handledBy: "helper-bot", via: "assistant", power: "mail", at: NOW - 60 * MIN });
  const answer = list(w, ["helper-bot"]);
  assert.equal(answer.yours.length, 2);
  const forPerson = answer.yours.find((item) => item.thread === "t1");
  assert.equal(forPerson.owedBy, null, "the person it acts for is named by their position, not their account");
  assert.equal(forPerson.handledBy, "you");
  assert.deepEqual(claimOwed(w.sql, { id: forPerson.id, actors: ["helper-bot"], sees, pathOf, now: NOW }), { ok: true, claimed: true });
  assert.equal(w.sql.exec("SELECT started_by FROM ws_obligations WHERE thread = 't1'").toArray()[0].started_by, "helper-bot");
});

test("the object op takes actors from the gateway only, and refuses a malformed call", () => {
  const w = world();
  const store = { sql: w.sql, rows: { byNoteId: (id) => (PATHS[id] ? { path: PATHS[id] } : null) } };
  assert.equal(DECISION_OPS.OWED, OWED_OP);
  assert.deepEqual(serveOwed(store, { actors: [] }, sees), { served: true, ok: false, error: "bad-call" });
  assert.deepEqual(serveOwed(store, { actors: [""] }, sees), { served: true, ok: false, error: "bad-call" });
  assert.equal(serveOwed(store, { actors: [ME] }, sees).ok, true);
  assert.deepEqual(serveOwed(store, { actors: [ME], claim: "nope" }, sees), { served: true, ok: false, error: "bad-call" });
  assert.deepEqual(serveOwed(store, { actors: [ME], claim: "ob-999" }, sees), { served: true, ok: false, error: "not-found" });
});

test("project_authority takes owed (a read) and claim (a write, with an id)", () => {
  assert.equal(validateArguments(authoritySchema, { action: "owed" }), null);
  assert.equal(validateArguments(authoritySchema, { action: "claim", id: "mail:n:t:x" }), null);
  assert.equal(readsProjectAuthority({ action: "owed" }), true);
  assert.equal(readsProjectAuthority({ action: "claim" }), false);
});

test("a position review is a row of its own: its rv- id, its topic, owed by position, and gone once decided", async () => {
  const { positionReviews } = await import("../src/workspaceStore/positionReviews.js");
  const w = world();
  const reviews = positionReviews(w.sql);
  // Planner (pos-2) asks the Chief (pos-1, the reader) to review; a second review owed by Designer is the team's.
  assert.equal(reviews.request({ actors: ["planner"], as: "pos-2", id: "rv-plan", topic: "Release checklist", revision: 4, require: [{ position: "pos-1" }], holds: ["finance"], at: NOW - 20 * MIN }).ok, true);
  assert.equal(reviews.request({ actors: ["planner"], as: "pos-2", id: "rv-copy", topic: "Copy pass", revision: 1, require: [{ position: "pos-3" }], at: NOW - 10 * MIN }).ok, true);
  // No note backs a review, so `pathOf` knows nothing of it; the row is still listed, by position.
  const answer = list(w);
  assert.equal(answer.yours.length, 1);
  const mine = answer.yours[0];
  assert.deepEqual([mine.source, mine.path, mine.topic, mine.position.id, mine.owedBy, mine.mayClaim], ["review", "rv-plan", "Release checklist", "pos-1", "you", true]);
  // The Chief oversees Designer (held) but is not in that review: the row is counted, its topic is not shown.
  assert.deepEqual(answer.team.map((item) => [item.path, item.topic, item.position.id]), [["rv-copy", null, "pos-3"]]);
  assert.equal(list(w, [OTHER]).yours[0].topic, "Copy pass");
  assert.deepEqual(claimOwed(w.sql, { id: mine.id, actors: [ME], sees, pathOf, now: NOW }), { ok: true, claimed: true });
  // Someone outside the chain sees neither.
  assert.deepEqual([list(w, ["outsider"]).yours.length, list(w, ["outsider"]).team.length], [0, 0]);
  // A note row keeps its note's path and no topic.
  w.owed.open({ source: "mail", noteId: "n-open", thread: "t9", owedBy: ME, at: NOW - MIN });
  assert.equal("topic" in list(w).yours.find((item) => item.source === "mail"), false);
  // Deciding clears the row.
  assert.equal(reviews.vote({ actors: [ME], as: "pos-1", id: "rv-plan", revision: 4, outcome: "approve", at: NOW }).status, "approved");
  assert.equal(list(w).yours.some((item) => item.path === "rv-plan"), false);
});

test("past 200, the rest come with next: each once, in order, counted the same on every page (SUPA-292)", () => {
  const w = world();
  for (let n = 0; n < 450; n += 1) w.owed.open({ source: "mail", noteId: "n-open", thread: `t${n}`, position: "pos-1", owedBy: ME, at: NOW - (n + 1) * MIN, due: n % 9 === 0 ? NOW - MIN : NOW + MIN });
  for (let n = 0; n < 210; n += 1) w.owed.open({ source: "mail", noteId: "n-open", thread: `p${n}`, position: "pos-2", owedBy: "planner", at: NOW - (n + 1) * MIN });
  const store = { sql: w.sql, rows: { byNoteId: (id) => (PATHS[id] ? { path: PATHS[id] } : null) } };
  const got = { yours: [], team: [] };
  let pages = 0;
  for (let next = undefined; next !== null; pages += 1) {
    const answer = serveOwed(store, { actors: [ME], ...(next === undefined ? {} : { next }) }, sees);
    assert.equal(answer.ok, true);
    assert.equal(answer.counts.yours.open, 450);
    assert.equal(answer.more, typeof answer.next === "string");
    for (const key of ["yours", "team"]) got[key].push(...answer[key].map((item) => item.id));
    next = answer.next ?? null;
  }
  assert.equal(pages, 3);
  assert.deepEqual([got.yours.length, new Set(got.yours).size, got.team.length, new Set(got.team).size], [450, 450, 210, 210]);
  for (const next of ["", "nonsense", "{}", 7, JSON.stringify({ now: NOW, yours: ["x"] })]) assert.equal(serveOwed(store, { actors: [ME], next }, sees).error, "bad-call", String(next));
  assert.equal(validateArguments(authoritySchema, { action: "owed", next: "c" }) ?? null, null);
});
