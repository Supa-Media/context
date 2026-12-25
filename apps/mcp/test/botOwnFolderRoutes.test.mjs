/**
 * The app's own routes take any grant, a bot run's included, so none of them may open or change what is private in a
 * bot's own folder (`docs/decisions/privacy-and-sharing/bots-own-folder.md`). Each case sends a run's own token to the
 * gateway's front door, against a workspace object holding the notes. Fake values throughout.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";

import { ownFolderName } from "../src/privacy/engine.js";
import { handleFileOp } from "../src/live/fileOpsRoute.js";
import { handleCollaboration } from "../src/live/collaborationRoute.js";
import { resolvePresentedSession } from "../src/http/presentedToken.js";
import { createControlPlane } from "../src/controlPlane/index.js";
import { storeForSession } from "../src/session.js";
import { frontDoorWorld, liveAt, post, skip, SLUG } from "./frontDoorWorld.mjs";

const OWN = `bots/${SLUG}/ledger`;
const NOTE = `${OWN}/MEMORY.md`;
const TRASHED = ".context/trash/2026-01-01T00-00-00-000Z";
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "", visibility: "private" }, { prefix: "open", visibility: "team" }], notes: [] };
const file = (id, path) => ({ id, path, kind: "file", at: 3, storageKey: `notes/${id}.md`, noteId: id, etag: `e-${id}` });
const ROWS = [file("0199a000-0000-7000-8000-000000000001", NOTE), file("0199a000-0000-7000-8000-000000000002", `${TRASHED}/${OWN}/gone.md`), file("0199a000-0000-7000-8000-000000000003", "open/plan.md")];
const BODIES = [["notes/0199a000-0000-7000-8000-000000000001.md", "secret words\n"], ["notes/0199a000-0000-7000-8000-000000000002.md", "old words\n"], ["notes/0199a000-0000-7000-8000-000000000003.md", "team words\n"]];

const world = (clientId = "context_bot_runner_ledger") => frontDoorWorld({ rules: RULES, rows: ROWS, bodies: BODIES, clientId, flags: ["bots.own-folder"] });
const at = (path, w) => resolvePresentedSession(new Request(`https://gateway.test${path}`, { headers: { authorization: `Bearer ${w.token}` } }), { pathToken: null, path, slug: null, controlPlane: createControlPlane(w.env) });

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
  assert.deepEqual([...(await at("/mcp", w)).grantedGroups], [ownFolderName(OWN)]);
  for (const path of ["/files/trash", "/collaboration", "/notes/read", "/presence", "/agent-activity"]) assert.deepEqual([...(await at(path, w)).grantedGroups], [], path);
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

test("and even a session that holds the folder changes nothing through them", { skip }, async (t) => {
  // The bucket's backup copies: taken, and nothing is there to read.
  t.mock.method(globalThis, "fetch", async (input, init) => ((init?.method ?? input?.method) === "PUT" ? new Response(null, { status: 200, headers: { etag: '"b1"' } }) : new Response(null, { status: 404 })));
  const w = await world();
  const session = await at("/mcp", w);
  const store = await storeForSession(session, w.env, createControlPlane(w.env));
  const request = (path, body) => new Request(`https://gateway.test${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  for (const [path, body] of ASKS) assert.equal((await handleFileOp(request(path, body), path, store, session)).status, 404, `${path} ${JSON.stringify(body)}`);
  // It reads the note, and neither a live edit nor a replacement of it goes in, by the route or by the store's own doors.
  const read = await handleCollaboration(request("/collaboration", { path: NOTE }), store, session, "https://gateway.test");
  assert.equal(read.status, 200);
  const held = await read.json();
  const replaced = await handleCollaboration(request("/collaboration", { path: NOTE, replacement: { expectedEtag: held.etag, text: "changed\n" } }), store, session, "https://gateway.test");
  assert.equal(replaced.status, 403);
  assert.equal((await replaced.json()).code, "READ_ONLY_ROW");
  const updated = await handleCollaboration(request("/collaboration", { path: NOTE, documentId: held.documentId, update: typed(held) }), store, session, "https://gateway.test");
  assert.equal(updated.status, 403);
  await assert.rejects(() => store.replaceInObject(NOTE, { expectedEtag: held.etag, text: "changed\n" }), { code: "READ_ONLY_ROW" });
  await assert.rejects(() => store.commitInObject(NOTE, { documentId: held.documentId, update: typed(held) }), { code: "READ_ONLY_ROW" });
  await assert.rejects(() => store.put(`${OWN}/new.md`, "x\n", { onlyIf: { absent: true }, tier: "private" }), { code: "READ_ONLY_ROW" });
  await unchanged(w);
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
