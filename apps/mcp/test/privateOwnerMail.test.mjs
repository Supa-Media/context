import assert from "node:assert/strict";
import { test } from "node:test";
import { privateOwnerMail } from "../src/workspaceStore/privateOwnerMail.js";
import { at, line, note, workspace } from "./mailRowsFixture.mjs";
import mail from "../../../packages/shared/src/mail.cjs";

test("private owner mail excludes groups, project mail, mixed participants, stale sources and missing proofs", async () => {
  const store = workspace();
  const card = { slug: "ledger", ownerFolder: "nora", path: "bots/nora/ledger/about.md" };
  const path = "bots/nora/ledger/mail/nora.md";
  store.rows.setHome("object");
  store.rows.putRules({ etag: "rules", accessVersion: 1, folders: [{ prefix: "bots", visibility: "private" }], notes: [] });
  const ask = line(at(1), "@nora", "ledger", "Check?");
  await store.make("n1", path, note([ask]));
  const proof = () => ({ account: "user", etag: store.objects.head("notes/n1.md").etag });
  const message = { type: "mail", from: "@nora", note: path, thread: mail.threadIdOf(at(1)),
    mailOriginId: "n1:" + Date.parse(at(1)), mailProof: proof() };
  const eligible = over => privateOwnerMail(store, card, { ...message, ...over });
  assert.equal(eligible({}), true);
  for (const over of [{ mailProof: null }, { note: "projects/work/mail.md" }, { note: "inbox/mail/groups/crew.md" },
    { from: "@lee" }, { others: [{ type: "mail" }] }, { mailOriginId: "n2:" + Date.parse(at(1)) }]) {
    assert.equal(eligible(over), false);
  }
  await store.put("n1", note([ask, line(at(2), "@lee", "ledger", "Join?")]));
  assert.equal(eligible({}), false);
  assert.equal(eligible({ mailProof: proof() }), false);
});
