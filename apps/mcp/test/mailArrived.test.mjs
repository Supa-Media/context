/**
 * TEX LOOK-AHEAD'S NEW-MAIL SIGNAL, THE CONTRACT'S SIDE (`packages/shared/src/texContract/mailArrived.cjs`; Steve
 * Jobs's brief `projects/backlog/tex-look-ahead/brief.md` in @supa). Tex's `mailArrived` step reads exactly these
 * fields, so their names, types and the "nothing else" rule are held here, and a Gmail pass that is asked for
 * arrivals hands back each new message's facts with no extra Gmail call and no subject, body or address.
 *
 *   node --test test/mailArrived.test.mjs
 */
/*
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-12-09).
 *
 *   `isMailArrived` accepting an extra key                    -> "a signal carrying anything else" fails
 *   `arrivalOf` reading read as `labels.has("UNREAD")`        -> "unread mail reads read: false" fails
 *   `arrivalOf` ignoring a From equal to the mailbox          -> "own address without SENT" fails
 *   `runIncrementalSync` answering arrivals unasked           -> "without arrivals: true" fails
 */

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { runIncrementalSync } from "../src/communications/gmailSync.js";
import { createFixtureGmail, createMemoryStore, fixtureMessage } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const require = createRequire(import.meta.url);
const contract = require("../../../packages/shared/src/texContract/mailArrived.cjs");
const {
  MAIL_ARRIVED_SIGNAL,
  MAIL_ARRIVED_FLAG,
  MAIL_ARRIVED_FIELDS,
  isMailArrived,
  arrivalOf,
  needsLook,
  startedBy,
  sentToQuery,
  sentAt,
  mailArrivedFacts,
  senderAddress,
} = contract;
const flags = require("../../../packages/shared/src/texShared/flags.cjs");

const ME = "p@example.invalid";

function message({ id = "m1", threadId = "t1", date = "2026-12-09T15:00:00.000Z", from = "Ada <ada@example.invalid>", labels = ["INBOX", "UNREAD"] } = {}) {
  return { ...fixtureMessage({ id, threadId, date, from, to: ME, subject: "Lunch Thursday?", text: "secret body" }), labelIds: labels };
}

test("the signal's name, flag and fields are the ones Tex's mailArrived step reads", () => {
  assert.equal(MAIL_ARRIVED_SIGNAL, "mailArrived");
  assert.equal(MAIL_ARRIVED_FLAG, "tex.mail-arrived");
  assert.deepEqual([...MAIL_ARRIVED_FIELDS], ["messageId", "threadId", "internalDate", "read", "fromSelf", "startedByPerson", "senderLastReplyAt"]);
  assert.ok(flags.isFlagId(MAIL_ARRIVED_FLAG), "the flag is on the list, so it is off until staff turn it on");
});

test("a well-formed signal passes; a missing, mistyped or extra field does not", () => {
  const good = { messageId: "m1", threadId: "t1", internalDate: 1765292400000, read: false, fromSelf: false, startedByPerson: true, senderLastReplyAt: null };
  assert.ok(isMailArrived(good));
  assert.ok(isMailArrived({ ...good, startedByPerson: null, senderLastReplyAt: 1765000000000 }));
  assert.ok(!isMailArrived({ ...good, read: "no" }), "read must be a boolean");
  assert.ok(!isMailArrived({ ...good, internalDate: "1765292400000" }), "internalDate must be a number");
  const { threadId, ...missing } = good;
  assert.ok(!isMailArrived(missing), "every field is present");
  assert.ok(!isMailArrived({ ...good, subject: "Lunch" }), "a signal carrying anything else is refused");
  assert.ok(!isMailArrived({ ...good, messageId: "../x" }), "ids are Gmail's shape");
});

test("unread mail from someone else reads read: false, fromSelf: false, and needs the further look", () => {
  const arrival = arrivalOf(message(), ME);
  assert.deepEqual(
    { ...arrival },
    { messageId: "m1", threadId: "t1", internalDate: Date.parse("2026-12-09T15:00:00.000Z"), read: false, fromSelf: false, sender: "ada@example.invalid" },
  );
  assert.ok(needsLook(arrival));
  const facts = mailArrivedFacts(arrival, { startedByPerson: true, senderLastReplyAt: 1765000000000 });
  assert.ok(isMailArrived(facts));
  assert.equal("sender" in facts, false, "the sender's address never reaches Tex");
});

test("read mail and the person's own mail are signalled for the skip route, with no further look", () => {
  const read = arrivalOf(message({ labels: ["INBOX"] }), ME);
  assert.equal(read.read, true);
  assert.ok(!needsLook(read));
  const sent = arrivalOf(message({ labels: ["SENT"] }), ME);
  assert.equal(sent.fromSelf, true);
  const ownAddress = arrivalOf(message({ from: `Me <${ME.toUpperCase()}>`, labels: ["INBOX", "UNREAD"] }), ME);
  assert.equal(ownAddress.fromSelf, true, "own address without SENT is still the person's own mail");
  assert.ok(!needsLook(ownAddress));
  assert.ok(isMailArrived(mailArrivedFacts(read)));
  assert.equal(mailArrivedFacts(read).startedByPerson, null);
});

test("drafts, spam, trash and messages without ids are no signal", () => {
  for (const label of ["DRAFT", "SPAM", "TRASH"]) assert.equal(arrivalOf(message({ labels: [label] }), ME), null, label);
  assert.equal(arrivalOf({ ...message(), threadId: undefined }, ME), null);
  assert.equal(arrivalOf(null, ME), null);
});

test("who started a thread is the oldest message's SENT label", () => {
  assert.equal(startedBy({ messages: [{ internalDate: "2", labelIds: ["INBOX"] }, { internalDate: "1", labelIds: ["SENT"] }] }), true);
  assert.equal(startedBy({ messages: [{ internalDate: "1", labelIds: ["INBOX"] }, { internalDate: "2", labelIds: ["SENT"] }] }), false);
  assert.equal(startedBy({}), null);
});

test("the sender's last reply is the person's sent mail to them within 30 days, read from its Date header", () => {
  assert.equal(sentToQuery("ada@example.invalid"), "in:sent to:ada@example.invalid newer_than:30d");
  const sent = { internalDate: "1", payload: { headers: [{ name: "Date", value: "Tue, 08 Dec 2026 10:00:00 -0500" }] } };
  assert.equal(sentAt(sent), Date.parse("2026-12-08T15:00:00.000Z"));
  assert.equal(sentAt({ internalDate: "1765000000000", payload: { headers: [] } }), 1765000000000);
  assert.equal(senderAddress('"Ada, L" <Ada@Example.invalid>'), "ada@example.invalid");
  assert.equal(senderAddress("not an address"), "");
});

async function pass(arrivals) {
  const messages = [
    message({ id: "u1", threadId: "t1", date: "2026-12-09T15:00:00.000Z" }),
    message({ id: "r1", threadId: "t2", date: "2026-12-09T14:00:00.000Z", labels: ["INBOX"] }),
    message({ id: "s1", threadId: "t3", date: "2026-12-09T13:00:00.000Z", from: ME, labels: ["SENT"] }),
  ];
  const gmail = createFixtureGmail({
    messages,
    history: { pages: [{ history: [{ messagesAdded: ["u1", "r1", "s1"].map((id) => ({ message: { id } })) }], historyId: "2000" }] },
  });
  const result = await runIncrementalSync({
    store: withServedTree(createMemoryStore({ conditionalCreate: true })),
    fetchImpl: gmail.fetchImpl,
    accessToken: "tok",
    mailboxSlug: "p-at-example-invalid",
    address: ME,
    folders: ["inbox", "sent"],
    startHistoryId: "1000",
    nonce: "n",
    quotaBytes: 1_000_000,
    ...(arrivals ? { arrivals: true } : {}),
  });
  return { result, calls: gmail.calls ?? [] };
}

test("a Gmail pass asked for arrivals answers each new message's facts, oldest first, nothing else", async () => {
  const { result } = await pass(true);
  assert.deepEqual(
    result.arrivals.map(({ messageId, read, fromSelf }) => ({ messageId, read, fromSelf })),
    [
      { messageId: "s1", read: true, fromSelf: true },
      { messageId: "r1", read: true, fromSelf: false },
      { messageId: "u1", read: false, fromSelf: false },
    ],
  );
  const text = JSON.stringify(result.arrivals.map((arrival) => mailArrivedFacts(arrival)));
  assert.ok(!text.includes("Lunch") && !text.includes("secret") && !text.includes("@"), "no subject, body or address in what Tex gets");
});

test("without arrivals: true the pass answers no arrivals, as before", async () => {
  const { result } = await pass(false);
  assert.equal("arrivals" in result, false);
});
