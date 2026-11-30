/**
 * Every form of an email id Tex can see, for `in_reply_to` and `forward` (`src/tools/email.js` `namedEmail`).
 *
 * The Kansi reply (2026-11-22): Tex passed the bare Gmail id "1a205a21935afbd5" and was refused "in_reply_to is not an
 * email id", then gave up. A form that names exactly one message is taken, written as the `email:<address>/<id>` it
 * means; the mailbox comes from the id, from `from`, or (with neither) the control plane's only Gmail. An inbox note's
 * `msg-<hex>` anchor is a hash of the id and is refused with the search to make.
 *
 * Sabotage record: returning `{ address: from }` for a note anchor fails "an inbox note's anchor"; dropping the
 * `from` from a bare id fails "a bare Gmail id".
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { namedEmail, readEmail } from "../src/tools/email.js";
import { emailGate } from "../src/tools/emailGate.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const BASE = { to: ["kansi@example.com"], subject: "Re: The lease", body: "Hi Kansi,\n\nThursday works.\n\nSeyi" };

test("a whole id, and one written without email:, name their own mailbox", () => {
  assert.deepEqual(namedEmail("in_reply_to", "email:seyi@example.com/1a205a21935afbd5"), { address: "seyi@example.com", messageId: "1a205a21935afbd5" });
  assert.deepEqual(namedEmail("in_reply_to", " seyi@example.com/1a205a21935afbd5 "), { address: "seyi@example.com", messageId: "1a205a21935afbd5" });
  assert.deepEqual(namedEmail("forward", "Seyi@Example.com/1a205a21935afbd5"), { address: "seyi@example.com", messageId: "1a205a21935afbd5" });
});

test("a bare Gmail id takes its mailbox from from, and with none leaves it to the control plane", () => {
  assert.deepEqual(namedEmail("in_reply_to", "1a205a21935afbd5", "seyi@example.com"), { address: "seyi@example.com", messageId: "1a205a21935afbd5" });
  assert.deepEqual(namedEmail("in_reply_to", "email:1a205a21935afbd5", "seyi@example.com"), { address: "seyi@example.com", messageId: "1a205a21935afbd5" });
  assert.deepEqual(namedEmail("in_reply_to", "1a205a21935afbd5"), { address: null, messageId: "1a205a21935afbd5" });
  const read = readEmail({ ...BASE, in_reply_to: "1a205a21935afbd5", from: "seyi@example.com" });
  assert.equal(read.email.from, "seyi@example.com");
  assert.equal(read.email.replyTo, "1a205a21935afbd5");
  const alone = readEmail({ ...BASE, in_reply_to: "1a205a21935afbd5" });
  assert.equal(alone.email.from, undefined, "no mailbox is picked here");
  assert.equal(alone.email.mailbox, undefined);
  assert.equal(alone.email.replyTo, "1a205a21935afbd5");
});

test("an inbox note's anchor, alone or after its path, is refused with the search that finds the id", () => {
  for (const given of ["msg-194b9459500761cd", "inbox/email/seyi-example-com/2026/11/22.md#msg-194b9459500761cd", "#msg-194b9459500761cd"]) {
    const named = namedEmail("in_reply_to", given, "seyi@example.com");
    assert.match(named.error, /anchor in their synced mail notes, not its email id/, given);
    assert.match(named.error, /search with args \{ email: true \}/);
  }
});

test("nothing that is not an id is taken", () => {
  for (const given of ["<CAF=abc@mail.example.test>", "the lease email", "Thursday", "lease-email", "", 7, "email:a@b.example/../x", "a/b/c"]) {
    assert.ok(namedEmail("forward", given, "seyi@example.com").error, String(given));
  }
});

test("a forward written as a bare id is read from the mailbox the check chose, and held naming it", async () => {
  const store = createMemoryStore();
  const reads = [];
  store.email = {
    check: async () => ({ ok: true, from: "seyi@example.com" }),
    read: async (address, id) => (reads.push([address, id]), { ok: true, message: { from: "Ana <ana@example.com>", subject: "Receipt", attachments: [] } }),
  };
  store.actor = { userId: "u1", clientId: "context_texts", client: "Tex" };
  const session = { workspaceId: "w1", actorUserId: "u1", actorClientId: "context_texts", scope: "private", scopes: [], egress: {} };
  const held = await emailGate({ to: ["books@example.com"], subject: "Fwd: Receipt", body: "For the books.", forward: "18fc0000000000aa" }, { store, session, target: { workspaceId: "w1" } });
  assert.equal(held.held, true);
  assert.deepEqual(reads, [["seyi@example.com", "18fc0000000000aa"]]);
  const keys = ((await store.list({ prefix: ".context/approvals/" })).objects ?? []).map((entry) => entry.key);
  const record = JSON.parse(await (await store.get(keys[0])).text());
  assert.equal(record.args.from, "seyi@example.com");
  assert.match(record.detail, /^From: seyi@example\.com$/m);
  // The approved replay reads the same email in the same mailbox.
  assert.deepEqual(readEmail(record.args).email.forward, "18fc0000000000aa");
  assert.equal(readEmail(record.args).email.from, "seyi@example.com");
});
