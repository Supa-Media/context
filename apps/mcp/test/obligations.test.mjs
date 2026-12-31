// SUPA-228 Step 0: one obligation and receipt for mail and comments, and role mail to a person-held or vacant position
// reaching the assistant holding the person's `mail` power (or the manager), behind CONTEXT_ORG_CORE.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import mail from "../../../packages/shared/src/mail.cjs";
import { botMailWatch } from "../src/workspaceStore/botMail.js";
import { botInbox } from "../src/workspaceStore/botInbox.js";
import { workspaceDecisionLedger } from "../src/workspaceStore/decisionLedger.js";
import { WORKING_IDLE_MS, isWorking, obligations } from "../src/workspaceStore/obligations.js";
import { deliveryOf } from "../src/workspaceStore/positionMail.js";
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

// Invented positions and people only.
const seat = (id, kind, actor, parent = null) => ({ id, kind, actor, parent, areas: [], path: `organization/positions/${id}.md` });
const SEATS = [
  seat("chief", "human", "user-chief"),
  seat("chief-assistant", "bot", "aide", "chief"),
  seat("other-lead", "human", "user-other", "chief"),
  seat("ops-lead", "bot", "opsbot", "chief"),
  seat("ops-vacancy", "bot", null, "ops-lead"),
  seat("chief-vacancy", "human", null, "chief"),
  seat("other-vacancy", "bot", null, "other-lead"),
];
const MAIL_POWER = { from: "chief-assistant", to: "chief", areas: [], actions: [], exclusions: [], expiresAt: null, powers: ["mail", "obligations"], grantedBy: "chief" };

function world({ orgCore = { hold: [] }, links = [MAIL_POWER] } = {}) {
  const sql = sqlite();
  const ledger = workspaceDecisionLedger(sql);
  assert.equal(seedChart(sql, { mailSeats: SEATS, links }).ok, true);
  const bots = {
    cardOfMail: (name) => (["aide", "opsbot", "stranger"].includes(name) ? { props: { belongs_to: "@chief" } } : null),
    mailOf: (v) => v,
  };
  const rows = { byNoteId: (id) => ({ path: "areas/test/mail/" + id + ".md" }) };
  let on = orgCore;
  const inbox = () => botInbox(sql, { rows, directory: () => bots, orgCore: () => on });
  const routines = { inbox: inbox(), bots, budget: () => null };
  const told = [];
  let text = "# Test\n";
  const watch = botMailWatch(sql, {
    rows,
    objects: { get: () => ({ body: new TextEncoder().encode(text) }) },
    facts: { props: () => ({ props: [] }) },
    tell: (m) => told.push(m.bot),
    defer: () => {},
    orgCore: () => on,
    routines,
  });
  let now = Date.now() - 5000;
  function send(from, to, replyTo, mailKind = "ask") {
    const at = new Date(++now).toISOString();
    const outcome = mail.appendMail(text, { from, to, at, replyTo, mailKind, text: "Check this request" });
    assert.equal(outcome.error, undefined);
    for (const change of outcome.changes) text = text.slice(0, change.from) + change.insert + text.slice(change.to);
    watch.noted("notes/n.md", { created: false, changed: true });
    watch.drain();
    return at;
  }
  return { sql, send, told, inbox, store: obligations(sql), setOrgCore: (v) => (on = v) };
}

test("the store: only a receipt from the debtor or handler clears; close and resolve by anyone; never by an older line", () => {
  const store = obligations(sqlite());
  const id = store.open({ source: "mail", noteId: "n", thread: "t", position: "chief", owedBy: "user-chief", handledBy: "aide", power: "mail", via: "assistant", at: 100, due: 500 });
  assert.ok(id);
  assert.deepEqual(store.receipt({ source: "mail", noteId: "n", thread: "t", by: "stranger", kind: "reply", at: 200 }), []);
  assert.deepEqual(store.receipt({ source: "mail", noteId: "n", thread: "t", by: "aide", kind: "reply", at: 50 }), []);
  assert.deepEqual(store.receipt({ source: "comment", noteId: "n", thread: "t", by: "aide", kind: "reply", at: 200 }), []);
  assert.equal(store.openFor("aide").length, 1);
  assert.equal(store.overdue(400).length, 0);
  assert.equal(store.overdue(600)[0].returnTo, "user-chief");
  assert.deepEqual(store.receipt({ source: "mail", noteId: "n", thread: "t", by: "aide", kind: "reply", at: 300 }), [id]);
  const done = store.get(id);
  // Recorded as "assistant for person, under power".
  assert.deepEqual([done.receipt.by, done.receipt.for_whom, done.receipt.power, done.receipt.kind], ["aide", "user-chief", "mail", "reply"]);
  assert.equal(store.openFor("aide").length, 0);
  // A repeated save of the same ask cannot reopen an answered obligation; a newer ask does.
  store.open({ source: "mail", noteId: "n", thread: "t", owedBy: "user-chief", handledBy: "aide", power: "mail", via: "assistant", at: 100 });
  assert.equal(store.openFor("aide").length, 0);
  store.open({ source: "mail", noteId: "n", thread: "t", owedBy: "user-chief", handledBy: "aide", power: "mail", via: "assistant", at: 400 });
  assert.equal(store.openFor("aide").length, 1);
  assert.equal(store.receipt({ source: "mail", noteId: "n", thread: "t", by: "anyone", kind: "close", at: 500 }).length, 1);
  // A comment ask: the doc change that took it out of the note is its receipt.
  store.open({ source: "comment", noteId: "d", thread: "k1", owedBy: "opsbot", at: 10, due: 20 });
  assert.equal(store.overdue(30).length, 0, "only an assistant's missed obligation goes back to a person");
  assert.equal(store.receipt({ source: "comment", noteId: "d", thread: "k1", by: "note", kind: "resolve", at: 40 }).length, 1);
  assert.equal(store.get(obligationIdOf("comment", "d", "k1", "opsbot")).receipt.for_whom, null);
  // Malformed input opens nothing.
  assert.equal(store.open({ source: "sms", noteId: "n", thread: "t", owedBy: "x", at: 1 }), null);
  assert.equal(store.open({ source: "mail", noteId: "n", thread: "t", owedBy: "x", via: "assistant", at: 1 }), null);
});

function obligationIdOf(...parts) {
  return parts.map((p) => encodeURIComponent(p)).join(":");
}

test("deliveryOf: person to their assistant, else the manager's; vacant to manager; held subtrees keep today's route", () => {
  const chart = { seats: SEATS, links: [MAIL_POWER] };
  const now = Date.now();
  assert.deepEqual(deliveryOf(chart, "chief", now), { handler: "aide", owedBy: "user-chief", via: "assistant", power: "mail" });
  assert.deepEqual(deliveryOf(chart, "chief-vacancy", now), { handler: "aide", owedBy: "user-chief", via: "assistant", power: "mail" });
  assert.deepEqual(deliveryOf(chart, "ops-vacancy", now), { handler: "opsbot", owedBy: "opsbot", via: "manager", power: null });
  // A person with no mail assistant of their own goes to their manager's assistant, still owed by them.
  assert.deepEqual(deliveryOf(chart, "other-lead", now), { handler: "aide", owedBy: "user-other", via: "manager", power: "mail" });
  assert.deepEqual(deliveryOf(chart, "other-vacancy", now), { handler: "aide", owedBy: "user-other", via: "manager", power: "mail" });
  // A held position, and everything under it, keeps today's route (an owner's positions until their own yes).
  assert.equal(deliveryOf(chart, "other-lead", now, { hold: ["other-lead"] }), null);
  assert.equal(deliveryOf(chart, "other-vacancy", now, { hold: ["other-lead"] }), null);
  assert.deepEqual(deliveryOf(chart, "chief", now, { hold: ["other-lead"] }).handler, "aide");
  // A numbered position answers to its old slug, and a hold by the slug still holds it.
  const numbered = { seats: SEATS.map((s) => (s.id === "other-lead" ? { ...s, id: "pos-9", aliases: ["other-lead"] } : s.parent === "other-lead" ? { ...s, parent: "pos-9" } : s)), links: [MAIL_POWER] };
  assert.equal(deliveryOf(numbered, "other-lead", now).owedBy, "user-other");
  assert.equal(deliveryOf(numbered, "other-vacancy", now, { hold: ["other-lead"] }), null);
  // A bot-held position answers itself: not rerouted.
  assert.equal(deliveryOf(chart, "ops-lead", now), null);
  // No grant anywhere up the chain, an expired grant, or a link without the mail power: nothing to reroute to.
  assert.equal(deliveryOf({ seats: SEATS, links: [] }, "other-lead", now), null);
  assert.equal(deliveryOf({ seats: SEATS, links: [{ ...MAIL_POWER, expiresAt: now - 1 }] }, "chief", now), null);
  assert.equal(deliveryOf({ seats: SEATS, links: [{ ...MAIL_POWER, powers: ["routine"] }] }, "chief", now), null);
  // Two assistants claiming the mail power is no single home: nothing is rerouted.
  const second = { ...MAIL_POWER, from: "ops-lead" };
  assert.equal(deliveryOf({ seats: SEATS, links: [MAIL_POWER, second] }, "chief", now), null);
  // A chain of vacancies with no holder at its top reroutes nothing.
  assert.equal(deliveryOf({ seats: [seat("a", "bot", null, "b"), seat("b", "bot", null)], links: [] }, "a", now), null);
});

test("role mail to a person-held position wakes the assistant holding the mail power; its reply is the receipt", () => {
  const { send, told, inbox, store } = world();
  const root = send("@sender", "role:chief");
  assert.deepEqual(told, ["aide"]);
  const asks = inbox().check("aide");
  assert.equal(asks.length, 1);
  assert.equal(asks[0].position, "chief");
  const [open] = store.openFor("aide");
  assert.deepEqual([open.owed_by, open.handled_by, open.power, open.via, open.position], ["user-chief", "aide", "mail", "assistant", "chief"]);
  // No message words are kept.
  assert.equal(JSON.stringify(store.get(open.id)).includes("Check this request"), false);
  // A stranger's reply clears nothing; the assistant's does.
  send("stranger", "everyone", root, "note");
  assert.equal(store.openFor("aide").length, 1);
  assert.equal(inbox().check("aide").length, 1);
  send("aide", "everyone", root, "note");
  assert.equal(store.openFor("aide").length, 0);
  assert.equal(inbox().check("aide").length, 0);
  assert.equal(store.get(open.id).receipt.for_whom, "user-chief");
});

test("vacant position mail reaches its manager; a close by anyone is a receipt", () => {
  const { send, told, inbox, store } = world();
  const root = send("@sender", "role:ops-vacancy");
  assert.deepEqual(told, ["opsbot"]);
  assert.equal(inbox().check("opsbot").length, 1);
  assert.equal(store.openFor("opsbot")[0].via, "manager");
  send("@sender", "everyone", root, "close");
  assert.equal(store.openFor("opsbot").length, 0);
  assert.equal(inbox().check("opsbot").length, 0);
});

test("flag off is today's route: no bot woken for a person or a vacancy, no obligation; receipts still land", () => {
  const { send, told, inbox, store, setOrgCore } = world({ orgCore: false });
  send("@sender", "role:chief");
  send("@sender", "role:ops-vacancy");
  assert.deepEqual(told, []);
  assert.equal(inbox().check("aide").length, 0);
  assert.equal(inbox().check("opsbot").length, 0);
  assert.equal(store.openFor("aide").length, 0);
  // Turned on, then off again: the record stays, the routing goes back, and the assistant's reply still clears it.
  setOrgCore({ hold: [] });
  const root = send("@sender", "role:chief");
  assert.equal(store.openFor("aide").length, 1);
  setOrgCore(false);
  send("@sender", "role:chief", null);
  assert.equal(told.filter((b) => b === "aide").length, 1);
  assert.equal(inbox().check("aide").length, 0, "flag off: routed mail waits in the position again");
  send("aide", "everyone", root, "note");
  assert.equal(store.openFor("aide").length, 0);
});

test("a person with no assistant reaches the manager's assistant; a held subtree keeps today's route", () => {
  const routed = world();
  routed.send("@sender", "role:other-lead");
  assert.deepEqual(routed.told, ["aide"]);
  assert.equal(routed.store.openFor("user-other")[0].via, "manager");
  const held = world({ orgCore: { hold: ["other-lead"] } });
  held.send("@sender", "role:other-lead");
  held.send("@sender", "role:other-vacancy");
  assert.deepEqual(held.told, []);
  assert.equal(held.store.openFor("aide").length, 0);
  assert.equal(held.inbox().check("aide").length, 0);
});

test("a policy whose eligible filled bot seats are fewer than its bot approvals cannot reach quorum", async () => {
  const { quorumReachable } = await import("../src/approvals/authorityChart.js");
  const positions = [seat("a", "bot", "bot-a"), seat("b", "bot", null), seat("c", "human", "user-c"), seat("d", "bot", "bot-d")];
  assert.equal(quorumReachable({ eligiblePositions: ["a", "d"], botApprovals: 2 }, positions), true);
  // A vacant seat and a person's seat count for nothing toward a bot quorum.
  assert.equal(quorumReachable({ eligiblePositions: ["a", "b", "c"], botApprovals: 2 }, positions), false);
  // One bot filling two eligible seats is one vote (evaluateQuorum counts by bot), so it fills one seat.
  const twice = [...positions, seat("e", "bot", "bot-a")];
  assert.equal(quorumReachable({ eligiblePositions: ["a", "e"], botApprovals: 2 }, twice), false);
  assert.equal(quorumReachable({ eligiblePositions: ["a", "e", "d"], botApprovals: 2 }, twice), true);
});

// Dev2, 2026-12-16: a claim says who is working on an open obligation now, for the office view's working vs waiting.
test("a claim: only the debtor or handler picks up; it lapses after WORKING_IDLE_MS idle; a receipt or a reopen ends it", () => {
  const store = obligations(sqlite());
  const id = store.open({ source: "mail", noteId: "n", thread: "t", position: "chief", owedBy: "user-chief", handledBy: "aide", power: "mail", via: "assistant", at: 100, due: 10_000_000 });
  store.open({ source: "mail", noteId: "n", thread: "t2", position: "chief", owedBy: "user-chief", handledBy: "aide", power: "mail", via: "assistant", at: 100 });
  store.open({ source: "comment", noteId: "d", thread: "k", owedBy: "opsbot", at: 100 });
  // A stranger, an older line, or a person's name typed in a line claims nothing.
  assert.deepEqual(store.start({ source: "mail", noteId: "n", thread: "t", by: "stranger", at: 200 }), []);
  assert.deepEqual(store.start({ source: "mail", noteId: "n", thread: "t", by: "aide", at: 50 }), []);
  assert.deepEqual(store.start({ source: "mail", noteId: "n", thread: "t", by: "user-chief", at: 200 }), []);
  assert.deepEqual(store.workload(300), { positions: [{ position: "chief", open: 2, working: 0, waiting: 2 }], names: [{ owedBy: "opsbot", open: 1, working: 0, waiting: 1 }] });
  // The handler picks it up; the person, by account, may too.
  assert.deepEqual(store.start({ source: "mail", noteId: "n", thread: "t", by: "aide", at: 200 }), [id]);
  let row = store.get(id);
  assert.deepEqual([row.started_by, row.started_at, row.worked_at], ["aide", 200, 200]);
  assert.equal(isWorking(row, 300), true);
  assert.deepEqual(store.workload(300).positions, [{ position: "chief", open: 2, working: 1, waiting: 1 }]);
  // A later pickup keeps the start and moves the last touch on.
  store.start({ source: "mail", noteId: "n", thread: "t", by: "aide", at: 1000 });
  row = store.get(id);
  assert.deepEqual([row.started_at, row.worked_at], [200, 1000]);
  // Idle past the window: back to waiting, with no write.
  const lapsed = 1000 + WORKING_IDLE_MS + 1;
  assert.equal(isWorking(store.get(id), lapsed), false);
  assert.deepEqual(store.workload(lapsed).positions, [{ position: "chief", open: 2, working: 0, waiting: 2 }]);
  // A pickup after the lapse starts a new claim.
  assert.deepEqual(store.start({ source: "mail", noteId: "n", thread: "t", by: "user-chief", at: lapsed, account: true }), [id]);
  row = store.get(id);
  assert.deepEqual([row.started_by, row.started_at], ["user-chief", lapsed]);
  // A claim never clears: the obligation is still open and still owed.
  assert.equal(row.receipt, null);
  assert.equal(store.openFor("aide").length, 2);
  // The comment ask's bot claims its own.
  assert.equal(store.start({ source: "comment", noteId: "d", thread: "k", by: "opsbot", at: lapsed }).length, 1);
  assert.deepEqual(store.workload(lapsed).names, [{ owedBy: "opsbot", open: 1, working: 1, waiting: 0 }]);
  // The receipt ends it: no longer counted at all.
  store.receipt({ source: "mail", noteId: "n", thread: "t", by: "aide", kind: "reply", at: lapsed + 1 });
  assert.equal(isWorking(store.get(id), lapsed + 2), false);
  assert.deepEqual(store.workload(lapsed + 2).positions, [{ position: "chief", open: 1, working: 0, waiting: 1 }]);
  assert.equal(store.startOne(id, { by: "aide", at: lapsed + 3 }), false, "an answered obligation cannot be claimed");
  // A newer ask reopens it unclaimed.
  store.open({ source: "mail", noteId: "n", thread: "t", position: "chief", owedBy: "user-chief", handledBy: "aide", power: "mail", via: "assistant", at: lapsed + 10 });
  row = store.get(id);
  assert.deepEqual([row.receipt, row.started_at, row.started_by, row.worked_at], [null, null, null, null]);
  // Handed back to the person: the assistant's claim goes with it.
  assert.equal(store.startOne(id, { by: "aide", at: lapsed + 11 }), true);
  store.open({ source: "mail", noteId: "n", thread: "t3", position: "chief", owedBy: "user-chief", handledBy: "aide", power: "mail", via: "assistant", at: lapsed + 10, due: lapsed + 20 });
  store.startOne(obligationIdOf("mail", "n", "t3", "user-chief"), { by: "aide", at: lapsed + 12 });
  store.handBack(lapsed + 30);
  assert.equal(store.get(obligationIdOf("mail", "n", "t3", "user-chief")).started_by, null);
});

test("an ack in the thread is the pickup: the handler's marks it working, a stranger's does nothing, and it stays owed", () => {
  const { send, inbox, store } = world();
  const root = send("@sender", "role:chief");
  const [open] = store.openFor("aide");
  send("stranger", "everyone", root, "ack");
  assert.equal(store.get(open.id).started_by, null);
  send("aide", "everyone", root, "ack");
  const row = store.get(open.id);
  assert.equal(row.started_by, "aide");
  assert.equal(isWorking(row, Date.now()), true);
  assert.equal(row.receipt, null, "an ack answers nothing");
  assert.equal(inbox().check("aide").length, 1);
  assert.deepEqual(store.workload(Date.now()).positions, [{ position: "chief", open: 1, working: 1, waiting: 0 }]);
  // The reply clears it, claim and all.
  send("aide", "everyone", root, "note");
  assert.deepEqual(store.workload(Date.now()).positions, []);
});
