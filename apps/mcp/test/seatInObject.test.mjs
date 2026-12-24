/**
 * The delegate seat checked inside the workspace object (`workspaceStore/seatCheck.js`, SUPA-194): Bug Basher's QA of
 * context#662 (Dec 9) found the live editor's commit could change another person's `delegate:` line. Every save the
 * object runs (an agent's or the app's whole-note save, a live editor's commit, a new note) is now held to it, with
 * who is writing taken from the session. Fake names only (@wren, @kim, @ana, Rex, Quill).
 *
 * ## Sabotage record
 *
 * Dropping the check from `serveInObject` fails the replace, repeated-line and live-edit cases; dropping it from
 * `serveCreateNote` fails "a new person card for someone else". Bringing back the `kind: person` condition fails "the
 * kind line can't be stepped around"; dropping `heldFromLiveRelay` from `enqueueLiveRelay` fails "a person card is
 * never relayed live" (Bug Basher's re-QA of #662).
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

const PATH = "areas/people/wren.md";
const NOTE_ID = "0199a000-0000-7000-8000-000000000001";
const KEY = `notes/${NOTE_ID}.md`;
const AREA_PATH = "areas/about.md";
const AREA_KEY = "notes/0199a000-0000-7000-8000-0000000000a1.md";
const AREA = "---\nowner: \"@wren\"\n---\n\n# Areas\n";
const CARD = '---\nkind: person\nholder: "@wren"\ndelegate: Rex\n---\n\n# Wren\n';
const MOVED = CARD.replace("delegate: Rex", "delegate: Quill");

const MEMBER = { userId: "user-kim", grantId: "grant-kim", name: "@kim", role: "member" };
const OWNER = { userId: "user-wren", grantId: "grant-wren", name: "@wren", role: "owner" };

function objectSide(setting) {
  const { sql, transact } = durableSqlite();
  const store = { sql, transact, objects: texObjects(sql), rows: workspaceRows(sql) };
  store.mirror = mirrorOutbox(sql);
  store.mirrorSoon = () => {};
  store.seatSetting = () => setting;
  store.areasRootNow = () => "areas";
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

/** A person card in an object-home workspace, its document started, and the routed store an outer layer copies. */
async function card(setting = "on") {
  const side = objectSide(setting);
  const behind = [];
  const routed = withWorkspaceRouting(bucketSide(), { workspaceId: "ws", client: side.client, defer: (work) => behind.push(work), log: () => {}, known: { home: "object", backfilledAt: 1 } });
  await routed.put(AREA_KEY, AREA);
  await routed.put(KEY, CARD);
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

test("another member's change to @wren's seat is refused by the object with SEAT_READ_ONLY, and the card is unchanged", async () => {
  const { outer, first, held } = await card();
  outer.actor = MEMBER;
  const answer = await replace(outer, first.etag, MOVED);
  assert.equal(answer?.served, true);
  assert.equal(answer.error?.code, "SEAT_READ_ONLY");
  assert.match(answer.error.message, /@wren/);
  assert.equal(await held(), CARD);
});

test("@wren changes her own seat through the object", async () => {
  const { outer, first, held } = await card();
  outer.actor = OWNER;
  const own = await replace(outer, first.etag, MOVED);
  assert.equal(own.error, undefined);
  assert.equal(await held(), MOVED);
});

test("another member may still edit the rest of @wren's card", async () => {
  const { outer, first } = await card();
  outer.actor = MEMBER;
  const words = await replace(outer, first.etag, CARD.replace("# Wren", "# Wren W."));
  assert.equal(words.error, undefined);
});

test("a repeated delegate line can't slip a change past the object's check", async () => {
  const { outer, first } = await card();
  outer.actor = MEMBER;
  const answer = await replace(outer, first.etag, CARD.replace("delegate: Rex\n", "delegate: Rex\ndelegate: Quill\n"));
  assert.equal(answer.error?.code, "SEAT_READ_ONLY");
});

test("a live edit to another person's seat is refused in the object, as whoever sent it", async () => {
  const { outer, first, held } = await card();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(first.update, "base64"));
  const ytext = doc.getText("note");
  const at = ytext.toString().indexOf("Rex");
  const before = Y.encodeStateVector(doc);
  ytext.delete(at, 3);
  ytext.insert(at, "Quill");
  const update = Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64");
  outer.actor = MEMBER;
  const answer = await outer.commitInObject({ path: PATH, key: KEY, noteId: NOTE_ID, documentId: first.documentId, update });
  assert.equal(answer?.served, true);
  assert.equal(answer.error?.code, "SEAT_READ_ONLY");
  assert.equal(await held(), CARD);
  outer.actor = OWNER;
  const owner = await outer.commitInObject({ path: PATH, key: KEY, noteId: NOTE_ID, documentId: first.documentId, update });
  assert.equal(owner.error, undefined);
});

test("with the seat off for @wren, the object holds nothing back", async () => {
  const { outer, first } = await card("@ben");
  outer.actor = MEMBER;
  const answer = await replace(outer, first.etag, MOVED);
  assert.equal(answer.error, undefined);
});

test("a new person card for someone else, with a seat, is refused", async () => {
  const { outer, store } = await card();
  outer.actor = MEMBER;
  const fresh = { path: "areas/people/ana.md", noteId: "0199a000-0000-7000-8000-000000000002", key: "notes/0199a000-0000-7000-8000-000000000002.md", text: CARD.replace("@wren", "@ana"), tier: "team", at: 2 };
  await assert.rejects(() => outer.createInObject(fresh), (error) => /who @ana's executive assistant/.test(error.message));
  assert.equal(store.objects.get(fresh.key), null);
});

test("the live editor is told the object's seat refusal as a 403", async () => {
  const { collaborationErrorResponse } = await import("../src/live/collaborationHttp.js");
  const { CollaborationError } = await import("@context/collaboration");
  const response = collaborationErrorResponse(new CollaborationError("SEAT_READ_ONLY", "refused: delegate on areas/people/wren.md is @wren's delegate seat"));
  assert.equal(response.status, 403);
  assert.equal((await response.json()).code, "SEAT_READ_ONLY");
});

test("the kind line can't be stepped around: a card with no kind: person is still guarded at a person's path", async () => {
  const { outer, first, held } = await card();
  outer.actor = MEMBER;
  // (a) dropping the kind line alone changes no seat, so it goes;
  const dropped = CARD.replace("kind: person\n", "");
  const step = await replace(outer, first.etag, dropped);
  assert.equal(step.error, undefined);
  // (b) the seat moved on a card with no kind line is still refused.
  const second = await readDocument(atPath(outer), PATH);
  const moved = await replace(outer, second.etag, dropped.replace("delegate: Rex", "delegate: Quill"));
  assert.equal(moved.error?.code, "SEAT_READ_ONLY");
  assert.match(await held(), /delegate: Rex/);
});

test("a person card is never relayed live while the seat is on, so no peer's editor commits another's seat edit", async () => {
  const { enqueueLiveRelay, heldFromLiveRelay } = await import("../src/presenceRoom/liveRelay.js");
  assert.equal(heldFromLiveRelay({ CONTEXT_DELEGATE_SEAT: "on" }, "areas/people/wren.md"), true);
  assert.equal(heldFromLiveRelay({ CONTEXT_DELEGATE_SEAT: "@wren" }, "2-areas/people/wren.md"), true);
  assert.equal(heldFromLiveRelay({ CONTEXT_DELEGATE_SEAT: "on" }, "areas/product/about.md"), false);
  assert.equal(heldFromLiveRelay({}, "areas/people/wren.md"), false, "with the seat off, person cards relay as before");
  assert.equal(heldFromLiveRelay({ CONTEXT_DELEGATE_SEAT: "off" }, "areas/people/wren.md"), false);
  const room = (env) => ({ env, liveRelayQueues: new WeakMap(), authorizeLiveRelay: async () => null, pumpLiveRelay() {} });
  const socket = (path) => ({ deserializeAttachment: () => ({ collaborationVersion: 2, canWrite: true, documentId: "doc-1", path }) });
  const frame = { documentId: "doc-1", d: "AAAA", accessToken: "t" };
  const held = room({ CONTEXT_DELEGATE_SEAT: "on" });
  const cardSocket = socket("areas/people/wren.md");
  await enqueueLiveRelay.call(held, cardSocket, frame);
  assert.equal(held.liveRelayQueues.has(cardSocket), false, "nothing queued for a person card");
  const other = room({ CONTEXT_DELEGATE_SEAT: "on" });
  const noteSocket = socket("areas/product/about.md");
  void enqueueLiveRelay.call(other, noteSocket, frame);
  assert.equal(other.liveRelayQueues.has(noteSocket), true, "any other note relays as before");
});
