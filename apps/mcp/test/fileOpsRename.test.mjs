/**
 * A rename from the app that asks the note's heading to follow (`POST /files/move`, `src/live/moveFollow.js`), through
 * the gateway's front door against a workspace object holding the note.
 *
 * 2026-12-30 (Dev2): naming a new note said "That file does not exist." and it stayed `untitled-<date>`. A rename that
 * asked for its heading went to the control plane, whose stopped copy of the tree had never heard of the note.
 *
 * Sabotage, each expected to fail a case here: refuse the `followHeading` key; drop the `onlyCurrent` of
 * `rewriteHeading`; drop `headingFor`'s encrypted or address check (`retitled`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { followMove, headingFor } from "../src/live/moveFollow.js";
import { SCOPE_READ, SCOPE_WRITE } from "../src/session.js";
import { frontDoorWorld, liveAt, post, skip, SLUG } from "./frontDoorWorld.mjs";

const ID = "0199a000-0000-7000-8000-000000000001";
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "open", visibility: "team" }], notes: [] };
const FROM = "open/untitled-2026-12-30.md";

async function world(t, body, path = FROM, scopes) {
  t.mock.method(globalThis, "fetch", async (input, init) =>
    (init?.method ?? input?.method) === "PUT" ? new Response(null, { status: 200, headers: { etag: '"b1"' } }) : new Response(null, { status: 404 }));
  const rows = [{ id: "d-open", path: "open", kind: "folder", at: 1 }, { id: ID, path, kind: "file", at: 3, storageKey: `notes/${ID}.md`, noteId: ID, etag: "e-1" }];
  const w = await frontDoorWorld({ rules: RULES, rows, bodies: [[`notes/${ID}.md`, body]], scopes, clientId: "context_console", backfilled: true });
  // The object decides moves once it holds the access set its rules were rendered from.
  w.object.store.access.put({ version: 1, rows: [{ token: "d-open", kind: "folder", path: "open", base: "team", grantees: [] }], pending: [], accounts: true, sealsChats: false, moving: 0 });
  w.object.store.access.mint(1);
  return w;
}
const rename = async (w, to, extra = { followHeading: true }, from = FROM) => {
  const response = await post(w, `/@${SLUG}/files/move`, { from, to, ...extra });
  return { status: response.status, body: await response.json() };
};
const textOf = async (w) => (await w.client.bodies.get(`notes/${ID}.md`)).text();

test("a new note takes its title as its name, in the object", { skip }, async (t) => {
  const w = await world(t, "# Interoperable context\n\n");
  const answer = await rename(w, "open/Interoperable context.md");
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(liveAt(w, FROM), null);
  assert.notEqual(liveAt(w, "open/Interoperable context.md"), null);
  assert.equal(await textOf(w), "# Interoperable context\n\n");
});

test("an owner's private note at the top of the workspace is renamed there", { skip }, async (t) => {
  const from = "untitled-2026-12-30.md";
  const w = await world(t, "# Interoperable context\n\n", from, ["context:read", "context:write", "context:private"]);
  const answer = await rename(w, "Interoperable context.md", { followHeading: true }, from);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.notEqual(liveAt(w, "Interoperable context.md"), null);
});

test("a rename from the list rewrites the heading, and answers the version it left", { skip }, async (t) => {
  const w = await world(t, "# Old name\n\nWords.\n");
  const answer = await rename(w, "open/New name.md");
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(await textOf(w), "# New name\n\nWords.\n");
  const read = await (await post(w, `/@${SLUG}/files/read`, { path: "open/New name.md" })).json();
  assert.equal(read.text, "# New name\n\nWords.\n");
  assert.equal(read.etag, answer.body.etag);
});

test("a rename that does not ask leaves the heading alone", { skip }, async (t) => {
  const w = await world(t, "# Old name\n");
  assert.equal((await rename(w, "open/New name.md", {})).status, 200);
  assert.equal(await textOf(w), "# Old name\n");
});

test("a name that is an address keeps its heading", { skip }, async (t) => {
  const w = await world(t, "# Everything here\n", "open/notes.md");
  assert.equal((await rename(w, "open/about.md", { followHeading: true }, "open/notes.md")).status, 200);
  assert.equal(await textOf(w), "# Everything here\n");
});

test("words saved between the read and the move are never overwritten", { skip }, async (t) => {
  const w = await world(t, "# Old name\n");
  const session = { scope: "private", grantedGroups: new Set(), scopes: [SCOPE_READ, SCOPE_WRITE] };
  let stored = { text: "# Old name\n", etag: "v1" };
  const seen = [];
  const store = {
    capabilities: { conditionalWrite: true, conditionalCreate: true },
    readInObject: async () => ({ collaboration: stored }),
    replaceInObject: async (path, input) => (seen.push(input), input.expectedEtag === stored.etag
      ? { served: true, result: { text: input.text, etag: "v3" } } : { error: { code: "CONFLICT", message: "changed" } }),
    get: async () => null,
    put: async () => ({ etag: "x" }),
  };
  const heading = await headingFor(store, "Old name.md", "open/New name.md");
  assert.deepEqual(heading, { text: "# New name\n", etag: "v1", was: "# Old name\n" });
  stored = { text: "# Somebody else's\n", etag: "v2" };
  const etag = await followMove(store, session, { from: "Old name.md", to: "open/New name.md", files: [{ from: "Old name.md", to: "open/New name.md" }], heading });
  assert.equal(etag, undefined, "the move stands, and the heading is left as it was written");
  assert.ok(seen.every((input) => input.onlyCurrent === undefined || input.onlyCurrent === true));
  assert.ok(w);
});

test("only true or false may be asked", { skip }, async (t) => {
  const w = await world(t, "# Old name\n");
  assert.equal((await rename(w, "open/New name.md", { followHeading: "yes" })).status, 400);
  assert.notEqual(liveAt(w, FROM), null);
});
