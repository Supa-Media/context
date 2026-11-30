/**
 * Where a chat's ledger is and the writer to it, kept once (`packages/shared/src/texContract/chatLedger.cjs`) and
 * reached by the gateway's own routes without importing Tex (a computer part's steps, `machines/jobRoutes.js`; the
 * contacts page, `http/texPage/serve.js`; the history read, `tools/notes/historyRead.js`).
 *
 * Fails if:
 *  - the gateway's `ledgerFor` reaches another ledger than the one its owner's chat was written to;
 *  - a session's writer reaches a ledger its store was not built for: another workspace's person, another group's chat,
 *    or a person's own one-to-one chat from a group grant that names no chat.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import * as shared from "../../../packages/shared/src/texContract/chatLedger.cjs";
import { DESK_LEDGER } from "../../../packages/shared/src/texContract/texStoreNames.cjs";
import { withTexRouting } from "../src/store/texRouting.js";
import { gatewayTexStore, ledgerFor } from "../src/texStore/wire.js";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const GROUP = "a".repeat(64);
const OTHER_GROUP = "b".repeat(64);
const bucket = { get: async () => null, head: async () => null, list: async () => ({ objects: [], delimitedPrefixes: [] }), put: async () => { throw new Error("the bucket is never written"); } };
const entry = (id) => ({ v: 1, id, at: 1_700_000_000_000, kind: "note", text: `note ${id}` });

test("the one-to-one chat is the desk's, and the gateway's ledgerFor keeps each owner's own", async () => {
  assert.equal(shared.ONE_TO_ONE_CHAT, DESK_LEDGER.chat);
  const env = { TEX_STORE: texStoreNamespace().namespace };
  await ledgerFor(env, { person: "ws_one" }).append(shared.ONE_TO_ONE_CHAT, [entry("e1")]);
  const read = await ledgerFor(env, { person: "ws_one" }).read(shared.ONE_TO_ONE_CHAT);
  assert.deepEqual(read.entries.map((kept) => kept.id), ["e1"]);
  assert.deepEqual((await ledgerFor(env, { person: "ws_two" }).read(shared.ONE_TO_ONE_CHAT)).entries, [], "another person's ledger is another object");
  assert.equal(ledgerFor(env, {}), null);
  assert.equal(ledgerFor(env, null), null);
  assert.equal(ledgerFor({}, { person: "ws_one" }), null, "no binding, no ledger");
});

test("a session's writer reaches only the chat its own store was built for", async () => {
  const env = { TEX_STORE: texStoreNamespace().namespace };
  const personal = { workspaceKind: "personal", workspaceId: "ws_me" };
  const own = withTexRouting(bucket, { workspaceId: "ws_me", texStore: gatewayTexStore(env) });
  const writer = shared.storeLedger(own, personal);
  writer.write([entry("mine")]);
  await writer.flush();
  assert.deepEqual((await ledgerFor(env, { person: "ws_me" }).read(shared.ONE_TO_ONE_CHAT)).entries.map((kept) => kept.id), ["mine"]);

  // A session naming another person's workspace over this store still writes only where the store was built for.
  const forged = shared.storeLedger(own, { workspaceKind: "personal", workspaceId: "ws_someone_else" });
  forged.write([entry("forged")]);
  await forged.flush();
  assert.deepEqual((await ledgerFor(env, { person: "ws_someone_else" }).read(shared.ONE_TO_ONE_CHAT)).entries, [], "another person's ledger is never written");

  // A group's store reaches its own chat and not another group's.
  const group = withTexRouting(bucket, { workspaceId: "ws_shared", chats: [GROUP], texStore: gatewayTexStore(env) });
  assert.ok(shared.storeLedger(group, { texChatId: GROUP, actorClientId: "context_texts_group" }));
  assert.equal(shared.storeLedger(group, { texChatId: OTHER_GROUP, actorClientId: "context_texts_group" }), null, "another group's chat is never reached");
  // A group grant that names no chat keeps none, never the person's own one-to-one ledger.
  assert.equal(shared.ledgerPlace({ actorClientId: "context_texts_group", workspaceKind: "personal", workspaceId: "ws_me" }), null);
  assert.equal(shared.storeLedger(own, { actorClientId: "context_texts_group", workspaceKind: "personal", workspaceId: "ws_me" }), null);
});

test("a job's writer tags every entry with the job, and keeps nothing when there is no writer", async () => {
  const appended = [];
  const writer = shared.jobTagged(shared.ledgerWriter({ append: async (chat, entries) => appended.push([chat, entries]) }, "texts"), { id: "job1", title: "Plan" });
  writer.write([entry("x"), null]);
  await writer.flush();
  assert.deepEqual(appended, [["texts", [{ ...entry("x"), jobId: "job1", jobTitle: "Plan" }]]]);
  assert.equal(shared.jobTagged(null, { id: "job1" }), null);
});
