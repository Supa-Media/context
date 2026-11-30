/**
 * Several of the person's Gmails can send and the email names none: Tex is
 * told which can, and names one, before anything is held or sent. The control
 * plane used to pick the oldest by itself, and an approved send went from a
 * stale second Gmail and never reached the connected test account's Sent,
 * while the person was told "sent" (google-review rehearsal, 2026-11-19).
 *
 * ## Sabotage record
 *
 *   `choose_sender` dropped from the mail client's refusals
 *     → "the mail client keeps choose_sender and its senders" fails
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { createEmailMethods } from "../src/controlPlane/email.js";
import { toolSaveEmailDraft, toolSendEmail } from "../src/tools/email.js";

const EMAIL = { to: ["jo@example.com"], subject: "Thursday", body: "Hi Jo,\n\nThursday at 3 works for me.\n\nSeyi" };
const SENDERS = ["old@gmail.example", "test@work.example"];
const text = (result) => result?.content?.[0]?.text ?? "";

test("the mail client keeps choose_sender and its senders, for a send and a draft", async () => {
  const methods = createEmailMethods({ post: async () => ({ ok: false, refused: "choose_sender", senders: [...SENDERS, 7] }) });
  assert.deepEqual(await methods.sendPersonEmail("token", "ws", EMAIL), { ok: false, refused: "choose_sender", senders: SENDERS });
  assert.deepEqual(await methods.savePersonEmailDraft("token", "ws", EMAIL), { ok: false, refused: "choose_sender", senders: SENDERS });
  // Any other refusal carries no senders.
  const other = createEmailMethods({ post: async () => ({ ok: false, refused: "no_sender", senders: SENDERS }) });
  assert.deepEqual(await other.sendPersonEmail("token", "ws", EMAIL), { ok: false, refused: "no_sender" });
});

test("send_email and save_email_draft name the Gmails that can, and never say it went", async () => {
  const store = { email: { send: async () => ({ ok: false, refused: "choose_sender", senders: SENDERS }), draft: async () => ({ ok: false, refused: "choose_sender", senders: SENDERS }) } };
  const sent = await toolSendEmail(store, EMAIL);
  assert.equal(sent.isError, true);
  assert.match(text(sent), /^Not sent: more than one of their Gmails can send \(old@gmail\.example, test@work\.example\)/);
  assert.match(text(sent), /with from set/);
  const saved = await toolSaveEmailDraft(store, EMAIL);
  assert.equal(saved.isError, true);
  assert.match(text(saved), /^Not saved: more than one of their Gmails can save drafts \(old@gmail\.example, test@work\.example\)/);
});

// 2026-11-29: the control plane now sends from the one Gmail that is the person's own sign-in address when the email
// names none (`personEmail.ts`). The person's yes must cover that sender: the check answers it before the hold, and the
// held call and its copy both name it.
test("an email naming no from is held with the sender the check chose, and its copy reads From: before the yes", async () => {
  const { emailGate } = await import("../src/tools/emailGate.js");
  const { createMemoryStore } = await import("./gmailSync/fixtures.mjs");
  const store = createMemoryStore();
  const checked = [];
  store.email = { check: async (email) => (checked.push(email), { ok: true, from: "seyi@example.com" }) };
  store.actor = { userId: "u1", clientId: "context_texts", client: "Tex" };
  const session = { workspaceId: "w1", actorUserId: "u1", actorClientId: "context_texts", scope: "private", scopes: [], egress: {} };
  const held = await emailGate(EMAIL, { store, session, target: { workspaceId: "w1" } });
  assert.equal(held.held, true);
  assert.equal(checked[0].from, undefined, "the check is asked with no from, and chooses");
  const keys = ((await store.list({ prefix: ".context/approvals/" })).objects ?? []).map((entry) => entry.key);
  assert.equal(keys.length, 1);
  const record = JSON.parse(await (await store.get(keys[0])).text());
  assert.equal(record.args.from, "seyi@example.com");
  assert.match(record.detail, /^From: seyi@example\.com$/m);
});

test("a choose_sender refusal lists every address and says to pick one of those, so the call again is one call", async () => {
  const store = { email: { send: async () => ({ ok: false, refused: "choose_sender", senders: SENDERS }) } };
  assert.match(text(await toolSendEmail(store, EMAIL)), /with from set to one of those/);
});
