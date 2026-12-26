/**
 * The app's own routes take any grant, a bot run's included, so none of them may open or change what is private in a
 * bot's own folder (`docs/decisions/privacy-and-sharing/bots-own-folder.md`). Each case sends a run's own token to the
 * gateway's front door, against a workspace object holding the notes. Fake values throughout.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";

import { eraseDocument, noteVersions, purgeHistory, tombstoneDocument } from "@context/collaboration";
import { ownFolderName } from "../src/privacy/engine.js";
import { handleFileOp } from "../src/live/fileOpsRoute.js";
import { handleCollaboration } from "../src/live/collaborationRoute.js";
import { resolvePresentedSession } from "../src/http/presentedToken.js";
import { resolveAgentSession } from "../src/http/agentSession.js";
import { createControlPlane, sha256Hex } from "../src/controlPlane/index.js";
import { storeForSession } from "../src/session.js";
import { callTool } from "../src/tools/dispatch.js";
import { objectToken } from "../src/workspaceStore/access.js";
import { frontDoorWorld, giveToken, liveAt, post, skip, SLUG } from "./frontDoorWorld.mjs";

const OWN = `bots/${SLUG}/ledger`;
const NOTE = `${OWN}/MEMORY.md`;
const TRASHED = ".context/trash/2026-01-01T00-00-00-000Z";
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "", visibility: "private" }, { prefix: "open", visibility: "team" }], notes: [] };
const file = (id, path) => ({ id, path, kind: "file", at: 3, storageKey: `notes/${id}.md`, noteId: id, etag: `e-${id}` });
const ROWS = [file("0199a000-0000-7000-8000-000000000001", NOTE), file("0199a000-0000-7000-8000-000000000002", `${TRASHED}/${OWN}/gone.md`), file("0199a000-0000-7000-8000-000000000003", "open/plan.md")];
const BODIES = [["notes/0199a000-0000-7000-8000-000000000001.md", "secret words\n"], ["notes/0199a000-0000-7000-8000-000000000002.md", "old words\n"], ["notes/0199a000-0000-7000-8000-000000000003.md", "team words\n"]];

const world = (clientId = "context_bot_runner_ledger") => frontDoorWorld({ rules: RULES, rows: ROWS, bodies: BODIES, clientId, flags: ["bots.own-folder"] });
const at = (path, w) => resolvePresentedSession(new Request(`https://gateway.test${path}`, { headers: { authorization: `Bearer ${w.token}` } }), { pathToken: null, path, slug: null, controlPlane: createControlPlane(w.env) });
/** The session at the agents' door, and the row a run's start leaves for it. */
const agent = (w) => resolveAgentSession(new Request("https://gateway.test/mcp", { headers: { authorization: `Bearer ${w.token}` } }), { slug: null, controlPlane: createControlPlane(w.env), env: w.env });
const started = async (w, until = Date.now() + 60_000) => w.client.runFolder.keep({ run: await sha256Hex(w.token), folder: OWN, until });

const ASKS = [
  ["/files/trash", { path: NOTE }],
  ["/files/move", { from: NOTE, to: `${OWN}/moved.md` }],
  ["/files/move", { from: NOTE, to: "open/MEMORY.md" }],
  ["/files/restore", { from: `${TRASHED}/${OWN}/gone.md`, to: `${OWN}/gone.md` }],
  ["/files/copy", { from: NOTE, to: "open/copy.md" }],
  ["/files/duplicate", { path: NOTE }],
];
const EDITS = [
  { path: NOTE },
  { path: NOTE, documentId: "doc_1", update: "AAA=" },
  { path: NOTE, replacement: { expectedEtag: "e-0199a000-0000-7000-8000-000000000001", text: "changed\n" } },
];

/** A live edit of the document the editor holds: a word typed at its start. */
function typed({ update }) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(update, "base64"));
  const before = Y.encodeStateVector(doc);
  doc.getText("content").insert(0, "typed ");
  return Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64");
}

async function unchanged(w) {
  assert.notEqual(liveAt(w, NOTE), null, "the note is where it was");
  assert.equal(liveAt(w, `${OWN}/gone.md`), null, "nothing was restored");
  for (const path of [`${OWN}/moved.md`, "open/MEMORY.md", "open/copy.md"]) assert.equal(liveAt(w, path), null, path);
  assert.equal(await (await w.client.bodies.get("notes/0199a000-0000-7000-8000-000000000001.md")).text(), "secret words\n");
}

test("a run holds its own folder at the agents' door and at no route of the app's", { skip }, async () => {
  const w = await world();
  assert.deepEqual([...(await agent(w)).grantedGroups], [], "a run nothing recorded, such as one started from another card");
  await started(w);
  assert.deepEqual([...(await agent(w)).grantedGroups], [ownFolderName(OWN)]);
  await w.client.runFolder.keep({ run: await sha256Hex(w.token), folder: `bots/${SLUG}/other`, until: Date.now() + 60_000 });
  assert.deepEqual([...(await agent(w)).grantedGroups], [], "another folder's row");
  await started(w, Date.now() - 1);
  assert.deepEqual([...(await agent(w)).grantedGroups], [], "a row past its time");
  for (const path of ["/files/trash", "/collaboration", "/notes/read", "/presence", "/agent-activity", "/mcp"]) assert.deepEqual([...(await at(path, w)).grantedGroups], [], path);
});

test("a later run given the same grant starts with nothing, and its transcript still remembers the earlier one", { skip }, async () => {
  const w = await world();
  await started(w);
  assert.equal((await agent(w)).grantedGroups.size, 1);
  // The control plane reuses the grant's row with a new token (`apps/convex/__tests__/botRunGrants.test.ts`).
  const next = objectToken("access", "pAlice", "b".repeat(43));
  await giveToken(w, next);
  const later = await agent({ ...w, token: next });
  assert.deepEqual([later.grantId, [...later.grantedGroups]], ["gAlice", []]);
  assert.deepEqual(await w.client.runFolder.recent({ bot: "ledger" }), { recent: true });
  assert.deepEqual(await w.client.runFolder.recent({ bot: "edger" }), { recent: false });
  assert.deepEqual(await w.client.runFolder.recent({ bot: "%" }), { recent: false });
});

test("the app's routes answer a run as if its private note weren't there", { skip }, async () => {
  const w = await world();
  for (const [path, body] of ASKS) {
    const response = await post(w, path, body);
    assert.deepEqual([response.status, await response.json()], [404, { error: "not_found" }], `${path} ${JSON.stringify(body)}`);
  }
  for (const body of EDITS) {
    const response = await post(w, "/collaboration", body);
    assert.deepEqual([response.status, await response.json()], [404, { error: "not_found" }], JSON.stringify(body));
  }
  await unchanged(w);
  assert.equal((await post(w, "/files/trash", { path: "open/plan.md" })).status, 200, "a team note is trashed as before");
});

/** A run's session at the agents' door, its store, and how a tool is called with them. */
async function run(t) {
  // The bucket's backup copies: taken, and nothing is there to read.
  t.mock.method(globalThis, "fetch", async (input, init) => ((init?.method ?? input?.method) === "PUT" ? new Response(null, { status: 200, headers: { etag: '"b1"' } }) : new Response(null, { status: 404 })));
  const w = await world();
  await started(w);
  const session = await agent(w);
  const store = await storeForSession(session, w.env, createControlPlane(w.env));
  store.actor = { workspaceId: "pAlice", workspaceKind: "personal", role: "owner", userId: "uAlice", clientId: session.actorClientId, grantId: "gAlice", name: `@${SLUG}` };
  const call = async (name, args) => {
    const said = await callTool(name, args, store, session.scope, {});
    return { error: said.isError === true, text: said.content[0].text };
  };
  return { w, session, store, call };
}

test("a session that holds the folder moves, trashes and copies nothing through them, and its saves are let in", { skip }, async (t) => {
  const { w, session, store } = await run(t);
  const request = (path, body) => new Request(`https://gateway.test${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  for (const [path, body] of ASKS) assert.equal((await handleFileOp(request(path, body), path, store, session)).status, 404, `${path} ${JSON.stringify(body)}`);
  await unchanged(w);
  // This world's object can't run the editing engine, so its doors answer null; what matters is that they aren't refused.
  const held = await (await handleCollaboration(request("/collaboration", { path: NOTE }), store, session, "https://gateway.test")).json();
  assert.equal(await store.replaceInObject(NOTE, { expectedEtag: held.etag, text: "changed\n" }), null);
  assert.equal(await store.commitInObject(NOTE, { documentId: held.documentId, update: typed(held) }), null);
});

test("a run saves its own private note through the workspace's object, and it stays private", { skip }, async (t) => {
  const { w, call } = await run(t);
  const read = await call("read_note", { path: NOTE });
  const saved = await call("write_note", { path: NOTE, content: "learned more\n", expected_etag: /etag: (\S+)/.exec(read.text)[1] });
  assert.equal(saved.error, false, saved.text);
  assert.match(saved.text, /visibility: private/);
  assert.match((await call("read_note", { path: NOTE })).text, /learned more/);
  assert.deepEqual((await post(w, "/collaboration", { path: NOTE })).status, 404, "nobody at the team tier sees it");
});

test("a run purges no history and takes no phrase out of the folder it keeps, and may join its mail", { skip }, async (t) => {
  const { w, session, store, call } = await run(t);
  assert.match((await call("read_note", { path: NOTE })).text, /secret words/);
  for (const ask of [{ redact: { purge: true } }, { redact: { phrase: "secret" } }]) {
    const said = await call("write_note", { path: NOTE, ...ask });
    assert.equal(said.error, true, JSON.stringify(ask));
    assert.match(said.text, /permission denied/, JSON.stringify(ask));
  }
  const open = new Request("https://gateway.test/collaboration", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: NOTE }) });
  assert.equal((await handleCollaboration(open, store, session, "https://gateway.test")).status, 200);
  const versions = await noteVersions(store, NOTE);
  assert.ok(versions.versions.length > 0);
  for (const entry of [purgeHistory, eraseDocument, tombstoneDocument]) await assert.rejects(() => entry(store, NOTE, {}), { code: "READ_ONLY_ROW" });
  assert.deepEqual(await noteVersions(store, NOTE), versions);
  await unchanged(w);
  const joined = [];
  store.mail = { join: async (...args) => (joined.push(args), { ok: true, mailbox: "mb_1" }) };
  await call("write_note", { path: NOTE, mail: { join: "ledger" } });
  assert.equal(joined.length, 1);
});

test("the workspace object itself moves, trashes and restores nothing for the name", { skip }, async () => {
  const w = await world();
  const caller = { scope: "team", groups: [ownFolderName(OWN)], userId: "uAlice" };
  const { write } = w.client;
  assert.equal((await write.trash({ path: NOTE, ...caller })).code, "NOT_FOUND");
  assert.equal((await write.restore({ from: `${TRASHED}/${OWN}/gone.md`, to: `${OWN}/gone.md`, ...caller })).code, "NOT_FOUND");
  assert.equal((await write.move({ from: NOTE, to: "open/MEMORY.md", ...caller })).ok, false);
  await unchanged(w);
  assert.equal((await write.trash({ path: "open/plan.md", ...caller })).ok, true, "a team note is trashed as before");
});
