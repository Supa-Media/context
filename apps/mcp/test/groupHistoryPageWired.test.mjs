/**
 * A group chat's history file paged back through the store a real gateway read goes through (CAP-31 follow-up,
 * Capabilities, 2026-12-01): `fetch` with `before` in production answered the plain newest 1,000 view, because
 * `groupHistoryRead.js` knew a chat's note key only as `tex/chat:<key>/notes/...`, and the history file is no Markdown
 * note: its row's key is `tex/chat:<key>/files/<uuid>.json` (`store/noteIdKeys.js` `idKeyFor`), so the page fell
 * through to the plain read in silence. `groupHistoryPage.test.mjs` used a fake store with a hand-made key and
 * passed.
 *
 * Here nothing is faked below the id layer's lookup: the store is `storeForBinding` (logical deletes, Tex routing,
 * the id layer), the chat's object is the real `TexStore` class (`texStoreFixture.mjs`), its history row holds the
 * marker the chat's home makes (`tools/texChatHome.js` `ensureFile`), the chat reaches this store only as a person's
 * session reaches a chat homed in its workspace (`texHomeChat`), and the read is a `read_note` call through
 * `callTool`, as `fetch` translates it.
 *
 * Sabotage record (temporary local edits, reverted, 2026-12-01), each fails a test here:
 *  - `CHAT_NOTE_KEY` back to `/notes/` only: "pages past the newest 1,000" fails (the plain view answers).
 *  - `groupHistoryPage` without `sealedLedger`: "an entry said while a member was away" fails.
 *  - the unavailable branch back to `return null`: "a page that cannot be served says so" fails.
 *
 * Every value here is fake: generated words ("message 17"), made-up ids and keys. This repository is public.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { storeForBinding } from "../src/store/factory.js";
import { gatewayTexStore, serveTexStore, texBucket } from "../src/texStore/wire.js";
import { texObjects } from "../src/texStore/objects.js";
import { callTool } from "../src/tools/dispatch.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { HISTORY_VIEW_MARKER } from "../src/texStore/historyView.js";
import { durableSql, texStoreNamespace } from "./texStoreFixture.mjs";

const CHAT = "c".repeat(64);
const WORKSPACE = "w-context";
const PATH = "tex/groups/kite-lamp-river/history.ledger.json";
const NOTE_ID = "0199a000-0000-7000-8000-0000000000b1";
/** The key a group home's history row is given: a file, not a Markdown note (`idKeyFor`). */
const ROW_KEY = `tex/chat:${CHAT}/files/${NOTE_ID}.json`;

const ADA = "a".repeat(32); // in the chat since before the members log
const CY = "e".repeat(32); // joined at T_JOIN
const T_START = Date.UTC(2026, 10, 1, 12);
const T_JOIN = T_START + 3_600_000;
const said = (n, at) => ({ id: `ev${n}`, eid: `${at}-000001`, kind: "text", at, from: { kind: "person", name: "Ada" }, text: `message ${n}` });
const members = (at) => ({
  id: "m1",
  kind: "step",
  at,
  step: "members",
  ok: true,
  output: { snap: "s1", part: 0, of: 1, started: T_START, members: { [ADA]: [[null, null]], [CY]: [[T_JOIN, null]] }, releases: [] },
});
const many = (count) => Array.from({ length: count }, (_, n) => said(n + 1, T_JOIN + 60_000 + n));

/**
 * The pinned workspace's store as a person's session builds it (`sessionStore.js`): its bucket, Tex's objects over the
 * real `TexStore`, the chat reached because the control plane says its home is here, and the id layer over a tree with
 * one row, the history file at `PATH` keyed in the chat's object.
 */
async function world(entries, { homeChat = async (chat) => chat === CHAT, rowKey = ROW_KEY, held = [], bucket = false } = {}) {
  const tex = texStoreNamespace();
  const bucketObjects = texObjects(durableSql());
  const env = { NATIVE_BINDINGS: "BUCKET", BUCKET: texBucket({ fetch: (request) => serveTexStore(bucketObjects, request) }), TEX_STORE: tex.namespace };
  const binding = { provider: "r2-binding", bindingName: "BUCKET", workspaceId: WORKSPACE, conditionalWrite: true, conditionalCreate: true };
  const lookup = async (paths) => ({
    keyed: true,
    notes: Object.fromEntries(paths.filter((path) => path === PATH).map((path) => [path, { state: "keyed", key: rowKey, etag: "row-etag", noteId: NOTE_ID }])),
  });
  const idLayout = { lookup, wrote: async () => ({}), adopt: async () => ({ adopted: false }), removed: async () => ({}) };
  const texStore = gatewayTexStore(env);
  // The session's access rows: the chat homes open to the team, as the pinned workspace serves them to the chat's people.
  const rows = { etag: "rows-1", accessVersion: 1, folders: [{ prefix: "tex", visibility: "team" }], notes: held.map((path) => ({ path, visibility: "private" })) };
  const store = withPrivacyAuthority(storeForBinding(binding, env, { texStore, texHomeChat: homeChat, idLayout }), { rules: rows });
  // The chat's own object, as its turns write it: the history row's marker and the ledger.
  const chatObject = texStore(`chat:${CHAT}`);
  await chatObject.put(`files/${NOTE_ID}.json`, HISTORY_VIEW_MARKER, { httpMetadata: { contentType: "application/json" } });
  if (bucket) await env.BUCKET.put(`files/${NOTE_ID}.json`, `{"entries":[]}`);
  for (let at = 0; at < entries.length; at += 100) await chatObject.ledger.append(CHAT, entries.slice(at, at + 100));
  return { store, calls: tex.calls };
}

const read = (store, args) => callTool("read_note", { path: PATH, ...args }, store, "team");
const textOf = (answer) => answer.content[0].text;
const bodyOf = (answer) => JSON.parse(textOf(answer).slice(textOf(answer).indexOf("{")));

test("the plain read through the real layering is the chat's newest 1,000 entries", async () => {
  const { store } = await world(many(1500));
  const plain = await read(store, {});
  assert.equal(plain.isError, undefined, textOf(plain).slice(0, 300));
  const view = bodyOf(plain);
  assert.equal(view.view.shown, 1000);
  assert.equal(view.view.older, true);
  assert.doesNotMatch(textOf(plain), /kind: tex-history/);
});

test("pages past the newest 1,000 entries with before, through the real layering", async () => {
  const { store } = await world(many(1500));
  const first = await read(store, { before: 400 });
  assert.equal(first.isError, undefined, textOf(first).slice(0, 300));
  assert.match(textOf(first), /^path: tex\/groups\/kite-lamp-river\/history\.ledger\.json\nvisibility: team\ntrust: untrusted\nkind: tex-history /);
  const page = bodyOf(first);
  assert.equal(page.entries.at(-1).text, "message 399");
  assert.ok(page.entries.every((entry) => entry.seq < 400));
  let last = page;
  for (let pages = 0; last.view.before !== undefined && pages < 10; pages += 1) {
    const next = bodyOf(await read(store, { before: last.view.before }));
    assert.equal(next.entries.at(-1).seq, last.view.before - 1, "no entry is skipped between pages");
    last = next;
  }
  assert.equal(last.entries[0].text, "message 1", "the chat's first entry, which the newest view never shows");
  assert.equal(last.view.older, false);
});

test("a job's own entries are read alone, through the real layering", async () => {
  const { store } = await world([...many(3), { id: "t1", kind: "tool", at: T_JOIN + 900_000, name: "write", jobId: "job-7", ok: true }]);
  const page = bodyOf(await read(store, { job: "job-7" }));
  assert.deepEqual(page.entries.map((entry) => entry.id), ["t1"]);
});

test("an entry said while a member now in the chat was away stays out of a page, counted in view.sealed", async () => {
  const { store } = await world([members(T_JOIN), said(1, T_JOIN - 60_000), said(2, T_JOIN + 60_000)]);
  const answer = await read(store, { before: 1_000 });
  assert.equal(answer.isError, undefined, textOf(answer).slice(0, 300));
  assert.doesNotMatch(textOf(answer), /message 1"/);
  assert.deepEqual(bodyOf(answer).entries.filter((entry) => entry.kind === "text").map((entry) => entry.text), ["message 2"]);
  assert.equal(bodyOf(answer).view.sealed, 1);
});

test("a caller who may not read the row gets not found, and the chat's ledger is never read", async () => {
  // The history file held back from the team by name: the chat's people who are not its owners may not read it.
  const { store, calls } = await world(many(5), { held: [PATH] });
  const before = calls.length;
  const hidden = await read(store, { before: 4 });
  assert.equal(hidden.isError, true);
  assert.match(textOf(hidden), /not found/);
  assert.deepEqual(calls.slice(before).filter((call) => call.op.startsWith("ledger")), []);
});

test("a page that cannot be served says so, never the plain newest view in its place", async () => {
  // The row is a group history file, but its key names no group chat's object (a file in the workspace's own
  // bucket): no chat's ledger to page, and the file's own bytes are no page.
  const { store } = await world(many(5), { rowKey: `files/${NOTE_ID}.json`, bucket: true });
  const answer = await read(store, { before: 4 });
  assert.equal(answer.isError, true);
  assert.match(textOf(answer), /paging is not available for this chat/);
  assert.doesNotMatch(textOf(answer), /"entries"/);
});
