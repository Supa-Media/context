/**
 * A memo checked inside the workspace object (`workspaceStore/memoCheck.js`; Architect, 2026-11-30: "enforce the memo
 * check inside the workspace Durable Object's note write path"). Every save the object runs (an agent's or the app's
 * whole-note save, a live editor's commit, a new note) is held to the memo's rule with who is writing taken from the
 * request's session (`store/workspaceRouting.js`), never from what the request asked to write. A save with no writer
 * fails closed.
 *
 * ## Sabotage record
 *
 * Dropping the check from `serveInObject` failed "a member's line in a memo…", "a live edit…" and "a save with no
 * writer…". Taking the writer from `store.actor` on the inner store only, without the accessor, failed "the writer comes
 * from the session…". Letting `createInObject` fall through on a refusal failed "a new memo…".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";

import { readDocument } from "@context/collaboration";
import { texObjects } from "../src/texStore/objects.js";
import { texBucket } from "../src/texStore/wire.js";
import { R2Store } from "../src/store/r2.js";
import { withWorkspaceRouting } from "../src/store/workspaceRouting.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { mailBots } from "../src/workspaceStore/mailBots.js";
import { durableSqlite } from "./durableSqlite.mjs";

const AREA_PATH = "areas/product/about.md";
const AREA_KEY = "notes/0199a000-0000-7000-8000-0000000000a1.md";
const AREA = '---\nowner: "@shyoh"\ndelegate: billy\n---\n\n# Product\n';
const PATH = "areas/product/mail/launch-memo.md";
const NOTE_ID = "0199a000-0000-7000-8000-000000000001";
const KEY = `notes/${NOTE_ID}.md`;
const MEMO =
  "---\nread_only: true\n---\n\n# Launch memo\n\n```mail\n- 2026-11-30T10:00:00.000Z billy (Billy · @shyoh) to everyone: We launch Monday.\n```\n";
const line = (from) => `- 2026-11-30T11:00:00.000Z ${from} (app) to everyone: Can we move it?\n`;
const posted = (from) => MEMO.replace("\n```\n", `\n${line(from)}\`\`\`\n`);

const MEMBER = { userId: "user-kim", grantId: "grant-kim", name: "@kim", role: "member" };
const OWNER = { userId: "user-shyoh", grantId: "grant-shyoh", name: "@shyoh", role: "owner" };

function objectSide() {
  const { sql, transact } = durableSqlite();
  const store = { sql, transact, objects: texObjects(sql), rows: workspaceRows(sql) };
  store.mirror = mirrorOutbox(sql);
  store.mirrorSoon = () => {};
  store.rows.pinWorkspace("ws");
  store.rows.put([
    { id: "row-area", noteId: "0199a000-0000-7000-8000-0000000000a1", path: AREA_PATH, kind: "file", at: 1, storageKey: AREA_KEY },
    { id: "row-1", noteId: NOTE_ID, path: PATH, kind: "file", at: 1, storageKey: KEY },
  ]);
  store.rows.setHome("object");
  store.rows.markBackfilled(1);
  const sent = [];
  const stub = { fetch: (request) => serveWorkspaceStore(store, request) };
  const ask = async (op, fields) => {
    sent.push({ op, fields });
    return await (await stub.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ ...fields, workspaceId: "ws" }) }))).json();
  };
  const client = {
    bodies: new R2Store(texBucket(stub)),
    collab: { replace: (fields) => ask("ws.collab.replace", fields), commit: (fields) => ask("ws.collab.commit", fields), create: (fields) => ask("ws.create", fields) },
  };
  return { store, client, sent };
}

function bucketSide() {
  const { sql } = durableSqlite();
  const store = { objects: texObjects(sql), rows: workspaceRows(sql) };
  return new R2Store(texBucket({ fetch: (request) => serveWorkspaceStore(store, request) }));
}

function atPath(routed) {
  const keyOf = (key) => (key === PATH ? KEY : key);
  return {
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: false },
    noteIdAt: async (path) => (path === PATH ? NOTE_ID : null),
    get: (key, ...rest) => routed.get(keyOf(key), ...rest),
    head: (key, ...rest) => routed.head(keyOf(key), ...rest),
    put: (key, ...rest) => routed.put(keyOf(key), ...rest),
    delete: (key, ...rest) => routed.delete(Array.isArray(key) ? key.map(keyOf) : keyOf(key), ...rest),
    list: (...rest) => routed.list(...rest),
  };
}

/** A memo in an object-home workspace, its document started, and the routed store an outer layer copies. */
async function memo() {
  const side = objectSide();
  const behind = [];
  const routed = withWorkspaceRouting(bucketSide(), { workspaceId: "ws", client: side.client, defer: (work) => behind.push(work), log: () => {}, known: { home: "object", backfilledAt: 1 } });
  await routed.put(AREA_KEY, AREA);
  await routed.put(KEY, MEMO);
  const first = await readDocument(atPath(routed), PATH);
  // The route sets the actor on the outermost store, a copy of this one's descriptors, as the id layer makes it.
  const outer = Object.create(Object.getPrototypeOf(routed), Object.getOwnPropertyDescriptors(routed));
  const held = async () => {
    while (behind.length) await Promise.allSettled(behind.splice(0));
    return await (await side.client.bodies.get(KEY)).text();
  };
  return { ...side, routed, outer, first, held };
}

const replace = (outer, etag, text) => outer.replaceInObject({ path: PATH, key: KEY, noteId: NOTE_ID, expectedEtag: etag, text });

test("a member's line in a memo is refused by the object with MAIL_READ_ONLY, and the note is unchanged", async () => {
  const { outer, first, held } = await memo();
  outer.actor = MEMBER;
  const answer = await replace(outer, first.etag, posted("@kim"));
  assert.equal(answer?.served, true);
  assert.equal(answer.error?.code, "MAIL_READ_ONLY");
  assert.match(answer.error.message, /@shyoh/);
  assert.deepEqual(answer.writes, []);
  assert.equal(await held(), MEMO);
});

test("the area's owner posts in the memo through the object", async () => {
  const { outer, first, held } = await memo();
  outer.actor = OWNER;
  const answer = await replace(outer, first.etag, posted("@shyoh"));
  assert.equal(answer?.served, true);
  assert.equal(answer.error, undefined);
  assert.equal(await held(), posted("@shyoh"));
});

test("the writer comes from the session the route set, never from the save", async () => {
  const { outer, first, sent } = await memo();
  outer.actor = MEMBER;
  // A line signed as the owner, sent by a member: the object judges the member.
  const answer = await replace(outer, first.etag, posted("@shyoh"));
  assert.equal(answer.error?.code, "MAIL_READ_ONLY");
  assert.deepEqual(sent.at(-1).fields.writer, { userId: "user-kim", grantId: "grant-kim", handle: "@kim" });
});

test("a save with no writer fails closed on a memo, and an ordinary save still goes", async () => {
  const { outer, first, held } = await memo();
  const refused = await replace(outer, first.etag, posted("@shyoh"));
  assert.equal(refused.error?.code, "MAIL_READ_ONLY");
  assert.equal(await held(), MEMO);
  // Not mail: a heading changed, the flag kept. Nothing to judge, so no writer is needed.
  const edited = MEMO.replace("# Launch memo", "# Launch memo (v2)");
  const ordinary = await replace(outer, first.etag, edited);
  assert.equal(ordinary.error, undefined);
  assert.equal(await held(), edited);
});

test("a member turning the memo off is refused; a bot bound to the delegate's name posts", async () => {
  const { outer, first, store } = await memo();
  outer.actor = MEMBER;
  const off = await replace(outer, first.etag, MEMO.replace("read_only: true", "read_only: false"));
  assert.equal(off.error?.code, "MAIL_READ_ONLY");
  mailBots(store.sql).bind("grant-kim", { bot: "billy", name: "Billy" });
  const bot = await replace(outer, first.etag, posted("billy"));
  assert.equal(bot.error, undefined, "the delegate's bot was refused");
});

test("a bot's helper never posts in a memo, even on a grant bound as the delegate", async () => {
  const { outer, first, store } = await memo();
  mailBots(store.sql).bind("grant-kim", { bot: "billy", name: "Billy" });
  outer.actor = { ...MEMBER, helper: { name: "Claude", bot: "billy" } };
  const answer = await replace(outer, first.etag, posted("billy"));
  assert.equal(answer.error?.code, "MAIL_READ_ONLY");
});

test("a live edit adding a member's line to a memo is refused in the object, as whoever sent it", async () => {
  const { outer, first, held } = await memo();
  // The editor's update: the member's line typed into the document at the version they read.
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(first.update, "base64"));
  const ytext = doc.getText("note");
  const at = ytext.toString().lastIndexOf("```");
  const before = Y.encodeStateVector(doc);
  ytext.insert(at, line("@kim"));
  const update = Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64");
  outer.actor = MEMBER;
  const answer = await outer.commitInObject({ path: PATH, key: KEY, noteId: NOTE_ID, documentId: first.documentId, update });
  assert.equal(answer?.served, true);
  assert.equal(answer.error?.code, "MAIL_READ_ONLY");
  assert.equal(await held(), MEMO);
  outer.actor = OWNER;
  const owner = await outer.commitInObject({ path: PATH, key: KEY, noteId: NOTE_ID, documentId: first.documentId, update });
  assert.equal(owner.error, undefined);
});

test("a new memo from a member is refused, and the refusal is thrown so nothing puts it the long way", async () => {
  const { outer, store } = await memo();
  outer.actor = MEMBER;
  const fresh = { path: "areas/product/mail/new-memo.md", noteId: "0199a000-0000-7000-8000-000000000002", key: "notes/0199a000-0000-7000-8000-000000000002.md", text: MEMO, tier: "team", at: 2 };
  await assert.rejects(() => outer.createInObject(fresh), (error) => error.code === "MAIL_READ_ONLY" && /@shyoh/.test(error.message));
  assert.equal(store.objects.get(fresh.key), null);
  outer.actor = OWNER;
  const made = await outer.createInObject(fresh);
  assert.equal(made?.served, true);
});

test("the live editor and the app are told the object's refusal as a 403 naming who can post", async () => {
  const { collaborationErrorResponse } = await import("../src/live/collaborationHttp.js");
  const { CollaborationError } = await import("@context/collaboration");
  const response = collaborationErrorResponse(new CollaborationError("MAIL_READ_ONLY", "refused: this mail is read-only (a memo), so only @shyoh can post here."));
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "forbidden", code: "MAIL_READ_ONLY", message: "refused: this mail is read-only (a memo), so only @shyoh can post here." });
});
