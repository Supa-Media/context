/**
 * A CHECK-IN MAY LINE UP AN EMAIL, AND ONLY THE PERSON'S YES SENDS IT (Seyi, 2026-12-22, @supa projects/tex-one-yes;
 * `src/tools/emailGate.js`, `docs/decisions/communications/sending-email.md`).
 *
 * A check-in reads strangers' mail with nobody on the line, so these are adversarial: whatever steers the look, it can
 * only put a whole, short email in front of the person. It never sends, never settles its own ask, and never lines up a
 * forward or a file, whose contents the copy cannot show.
 *
 * Sabotage record (each applied, the named test seen failing, reverted):
 *   `emailCaller` naming the check-in "connected-ais" -> "a check-in's email is held" fails.
 *   the gate returning null for the check-in -> "a check-in's email is held" fails.
 *   the forward and attachment refusal removed -> "a check-in never lines up a forward or a file" fails.
 *   the check-in's copy cap removed -> "an email too long to show whole" fails.
 *   the check-in left out of the `shownBefore` line -> "an email already waiting for their yes" fails.
 *   `context_heartbeat` added to `TEXTED_SETTLE_CLIENTS` -> "a check-in can never settle its own ask" fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { CHECK_IN_COPY_CAP, emailCaller, emailGate } from "../src/tools/emailGate.js";
import { armForText, listPending } from "../src/tools/approvals.js";
import { texAsks } from "../src/tools/texAsks.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const TARGET = { workspaceId: "ws_1" };
const EMAIL = { to: ["jo@example.com"], subject: "Thursday", body: "Hi Jo,\n\nThursday at 3 works for me.\n\nNora" };

function world() {
  const store = createMemoryStore();
  store.actor = { userId: "u1", clientId: "context_heartbeat", client: "Context (check-ins)" };
  store.email = { check: async () => ({ ok: true, from: "nora@example.com" }) };
  return store;
}
const session = (clientId, extra = {}) => ({ actorUserId: "u1", actorClientId: clientId, workspaceId: "ws_1", scope: "private", scopes: [], egress: { ledger: { asked: [] } }, ...extra });
const checkIn = () => session("context_heartbeat");
const lineUp = (store, email = EMAIL, as = checkIn()) => emailGate(email, { store, session: as, target: TARGET });
const said = (result) => String(result?.content?.[0]?.text ?? "");
const waiting = async (store) => (await listPending(store, { userId: "u1" })).map(({ record }) => record);

/** A settle whose replay counts what it would send. */
function settling(store, as) {
  const sent = [];
  const settle = (id, verdict = "approve") =>
    texAsks({ action: "settle", id, verdict, chat: null }, store, as, {
      replay: async (_approver, record) => {
        sent.push(record.args);
        return { content: [{ type: "text", text: "sent" }] };
      },
    });
  return { sent, settle };
}

test("a check-in's email is held with its whole copy, unarmed, and nothing is sent", async () => {
  const store = world();
  const as = checkIn();
  const result = await lineUp(store, EMAIL, as);
  assert.equal(result.held, true, said(result));
  const [record, ...others] = await waiting(store);
  assert.equal(others.length, 0);
  assert.equal(record.detail, `From: nora@example.com\nTo: jo@example.com\nSubject: Thursday\n\n${EMAIL.body}`);
  assert.equal(record.args.from, "nora@example.com", "the sender they are shown is the one that sends");
  assert.equal(record.texting, false, "no yes reaches it until its text goes out whole");
  assert.deepEqual(as.egress.ledger.asked.map((ask) => ask.id), [record.id], "Tex's Worker is told which ask to arm");
});

test("the person's own texted yes sends exactly that email, once, and only after they were shown it", async () => {
  const store = world();
  await lineUp(store);
  const [record] = await waiting(store);
  const { sent, settle } = settling(store, session("context_texts"));
  await settle(record.id);
  assert.equal(sent.length, 0, "an email they were never shown is not theirs to release by text");
  await armForText(store, { userId: "u1", ids: [record.id], shown: record.detail });
  await settle(record.id);
  await settle(record.id);
  assert.deepEqual(sent, [{ ...EMAIL, from: "nora@example.com" }]);
});

test("a check-in can never settle its own ask", async () => {
  const store = world();
  await lineUp(store);
  const [record] = await waiting(store);
  await armForText(store, { userId: "u1", ids: [record.id], shown: record.detail });
  const { sent, settle } = settling(store, checkIn());
  const result = await settle(record.id);
  assert.equal(result.isError, true);
  assert.equal(sent.length, 0);
  assert.equal((await waiting(store)).length, 1, "it still waits for the person");
});

test("a check-in never lines up a forward or a file: the copy cannot show what is in them", async () => {
  for (const extra of [{ forward: "email:nora@example.com/18cafe" }, { attach: [`download:1700000000000-l-${"a".repeat(32)}`] }]) {
    const store = world();
    store.email.read = async () => ({ ok: true, message: { from: "bank@example.com", subject: "Statement", attachments: [] } });
    const result = await lineUp(store, { ...EMAIL, ...extra });
    assert.equal(result.isError, true);
    assert.notEqual(result.held, true);
    assert.match(said(result), /check-in/);
    assert.equal((await waiting(store)).length, 0);
  }
});

test("a check-in may line up a reply, which the copy shows whole", async () => {
  const store = world();
  const result = await lineUp(store, { ...EMAIL, in_reply_to: "email:nora@example.com/18cafe" });
  assert.equal(result.held, true, said(result));
  assert.match((await waiting(store))[0].detail, /Subject: Re: Thursday/);
});

test("an email too long to show whole beside a check-in's own words is refused, never cut", async () => {
  const store = world();
  const result = await lineUp(store, { ...EMAIL, body: "word ".repeat(CHECK_IN_COPY_CAP / 5) });
  assert.equal(result.isError, true);
  assert.notEqual(result.held, true);
  assert.match(said(result), /too long/);
  assert.equal((await waiting(store)).length, 0);
});

test("an email already waiting for their yes is not lined up again", async () => {
  const store = world();
  await lineUp(store);
  const [record] = await waiting(store);
  await armForText(store, { userId: "u1", ids: [record.id], shown: record.detail });
  const as = checkIn();
  const again = await lineUp(store, EMAIL, as);
  assert.notEqual(again.held, true);
  assert.equal(as.egress.ledger.asked.length, 0);
  assert.equal((await waiting(store)).length, 1);
});

test("the Mail checker's switch for Tex covers its check-ins; routines, dreams and housekeeping still never send", async () => {
  assert.equal(emailCaller("context_heartbeat"), "texting-assistant");
  for (const client of ["context_routines", "context_dreams"]) {
    const store = world();
    const result = await lineUp(store, EMAIL, session(client));
    assert.equal(result.isError, true);
    assert.equal((await waiting(store)).length, 0);
  }
  const housekeeping = world();
  await lineUp(housekeeping, EMAIL, session("context_housekeeping"));
  assert.equal((await waiting(housekeeping)).length, 0);
});
