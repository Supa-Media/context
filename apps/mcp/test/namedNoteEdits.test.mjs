// A note held to the people named on its row, through the app's own routes: who may save it is who is named to edit, not
// who has a role that writes (src/privacy/noteEdit.js, src/live/noteWriteRoute.js, src/live/collaborationRoute.js).
// The real gateway over the real object's code: the names come from the object's rows as the store opens.
//
// Sabotage, each confirmed to fail here: `mayEditNote` answering by the write scope alone; answering yes for a name
// without `!edit`; its client check gone; either route's `VIEW_ONLY` refusal gone; the route asking the write scope again.
import { test } from "node:test";
import assert from "node:assert/strict";

import { workspaceClient } from "../src/workspaceStore/api.js";
import { keepRules } from "../src/workspaceStore/accessWrite.js";
import worker from "../src/index.js";
import { authorizeLiveRelay, presenceClientKey } from "../src/live/relayAuthorization.js";
import { moveOutcome } from "../src/privacy/landing.js";
import { mayEditNote } from "../src/privacy/noteEdit.js";
import { PWID, SLUG, USER, open, save, send, skip, withBucket, world } from "./noteWriteWorld.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";

const SECRET_ID = "0199a000-0000-7000-8000-000000000003";
const SECRET = "areas/secret.md";

/** The person as `role` here, with `grantees` on the private note, and a session that may write only where `scopes` says. */
async function named(role, grantees, scopes = role === "member" ? ["context:read"] : undefined, accounts = false, more = {}) {
  const w = await world({ ...(scopes ? { scopes } : {}), ...more.world });
  const { rows, access, members } = w.object.store;
  members.put("members", [{ userId: USER, personalWorkspaceId: PWID, role, groups: [], groupIds: [], at: 2 }]);
  await workspaceClient(w.env, PWID).access.reach.put([{ workspaceId: PWID, slug: SLUG, kind: "shared", role, groups: [], at: 2 }]);
  access.put({ version: 5, rows: [...(more.access ?? []), { token: "d-areas", kind: "folder", path: "areas", base: "team", grantees: [] }, { token: SECRET_ID, kind: "file", path: SECRET, base: "private", grantees }], pending: [], accounts, sealsChats: false, moving: 0 });
  access.recordParity({ version: 5, audiences: { member: { equal: true }, guest: { equal: true } } }, 1);
  keepRules({ rows, access, now: 5 }, 5);
  return w;
}
const me = (roleHere) => [{ kind: "user", id: USER, role: roleHere }];
const live = async (w, body) => {
  const response = await send(w, `/@${SLUG}/collaboration`, body);
  return { status: response.status, body: await response.json() };
};

test("an editor named to view reads the note and can't change it, by a save or by typing", { skip }, withBucket(async () => {
  const w = await named("editor", me("view"));
  const read = await open(w, SECRET);
  assert.equal(read.status, 200, JSON.stringify(read));
  const refused = await save(w, { path: SECRET, text: "# Changed\n", expectedEtag: read.body.etag });
  assert.deepEqual([refused.status, refused.body.code], [403, "VIEW_ONLY"]);
  const typed = await live(w, { path: SECRET, replacement: { expectedEtag: read.body.etag, text: "# Changed\n" } });
  assert.deepEqual([typed.status, typed.body.code], [403, "VIEW_ONLY"]);
  assert.match((await open(w, SECRET)).body.text, /Not for members/);
  // Nor by a save the gateway would hand on, nor through a page already open, nor by putting it in the trash.
  const form = "```form\ntitle: Ask\nfields:\n  - name: a\n    type: text\n```\n";
  assert.equal((await save(w, { path: SECRET, text: form, expectedEtag: read.body.etag })).body.code, "VIEW_ONLY");
  const trashed = await send(w, `/@${SLUG}/files/trash`, { path: SECRET });
  assert.notEqual(trashed.status, 200);
  assert.equal((await open(w, SECRET)).status, 200);
  // A note open to the team is theirs to change, as their role says.
  const daniel = await open(w, "areas/daniel-2.md");
  assert.equal((await save(w, { path: "areas/daniel-2.md", text: "# Daniel two\n", expectedEtag: daniel.body.etag })).status, 200);
}));

test("words typed live are passed on only from someone who may change the note", { skip }, withBucket(async () => {
  for (const [role, given, may] of [["editor", "view", false], ["editor", "edit", true], ["member", "view", false], ["member", "edit", true]]) {
    const w = await named(role, me(given));
    const opened = await live(w, { path: SECRET });
    assert.equal(opened.status, 200, JSON.stringify(opened));
    const { documentId } = opened.body;
    const sender = { grantId: "gAlice", workspaceId: PWID, workspaceSlug: SLUG, path: SECRET, documentId, clientKey: await presenceClientKey("context_console") };
    const answered = await authorizeLiveRelay(w.env, { sender, accessToken: w.token, documentId, recipients: [] });
    assert.equal(answered.sender, may, `${role} named to ${given}`);
    // The room is told the same as the socket opens, so the page is one that types or one that watches.
    let told = null;
    w.env.PRESENCE_ROOM = { idFromName: (name) => name, get: () => ({ fetch: async (request) => ((told = JSON.parse(request.headers.get("x-presence-member"))), new Response("ok")) }) };
    await worker.fetch(new Request(`https://gateway.test/@${SLUG}/presence?${new URLSearchParams({ note: SECRET, collaboration: "2", documentId })}`, { headers: { authorization: `Bearer ${w.token}`, upgrade: "websocket" } }), w.env, createWorkerCtx());
    assert.equal(told?.canWrite, may, `${role} named to ${given}, as the socket opens`);
  }
}));

test("typing reaches the people the workspace names on the note now, whatever the control plane's rows say", { skip }, withBucket(async () => {
  const people = [...me("edit"), { kind: "user", id: "uBen", role: "view" }];
  const w = await named("editor", people);
  const { store } = w.object;
  store.members.put("members", ["uBen", "uCy"].map((userId) => ({ userId, personalWorkspaceId: `p${userId}`, role: "editor", groups: [], groupIds: [], at: 2 })));
  const { documentId } = (await live(w, { path: SECRET })).body;
  const sender = { grantId: "gAlice", workspaceId: PWID, workspaceSlug: SLUG, path: SECRET, documentId, clientKey: await presenceClientKey("context_console") };
  // Ben was named since the control plane's rows stopped; Cy was taken off since; Dot's row names no person.
  const row = (grantId, userId, grantedNames = []) => ({ grantId, workspaceId: PWID, scopes: ["context:read", "context:write"], role: "editor", kind: "shared", grantedNames, ...(userId ? { userId } : {}) });
  const sessions = [row("gBen", "uBen"), row("gCy", "uCy", [`#${SECRET_ID}`]), row("gDot", null, [`#${SECRET_ID}`])];
  const bucket = globalThis.fetch;
  globalThis.fetch = async (input, init) => (new URL(input instanceof Request ? input.url : input).pathname === "/gateway/sessions/by-grant" ? Response.json({ sessions }) : await bucket(input, init));
  try {
    const recipients = sessions.map(({ grantId }) => ({ id: grantId, grantId }));
    const reached = async () => [...(await authorizeLiveRelay(w.env, { sender, accessToken: w.token, documentId, recipients })).recipients];
    assert.deepEqual(await reached(), ["gBen"]);
    // A workspace that doesn't answer closes nobody's socket: Convex still says who is a member.
    store.members.rowGrants.heldByEach = () => assert.fail("no answer");
    assert.deepEqual(await reached(), ["gCy", "gDot"]);
    // While the rows can't say, a member keeps the names they joined with; someone who left, or is nobody, holds none.
    store.members.rowGrants.heldByEach = () => null;
    assert.deepEqual(await reached(), ["gCy"]);
    store.members.remove("members", ["uCy"], 9);
    assert.deepEqual(await reached(), []);
  } finally {
    globalThis.fetch = bucket;
  }
}));

test("typing in the pinned workspace reaches every account only where the note is open to them now", { skip }, withBucket(async () => {
  for (const isOpen of [true, false]) {
    const w = await named("editor", isOpen ? [...me("edit"), { kind: "accounts", id: "accounts", role: "view" }] : me("edit"), undefined, true);
    const { documentId } = (await live(w, { path: SECRET })).body;
    const sender = { grantId: "gAlice", workspaceId: PWID, workspaceSlug: SLUG, path: SECRET, documentId, clientKey: await presenceClientKey("context_console") };
    // New's row brings no name for the note; Old's brings one from before it was closed.
    const row = (grantId, names) => ({ grantId, userId: `u${grantId}`, workspaceId: PWID, scopes: ["context:read"], role: "member", kind: "shared", grantedNames: ["#reads-as-guest", ...names] });
    const sessions = [row("gNew", []), row("gOld", [`#${SECRET_ID}`])];
    const bucket = globalThis.fetch;
    globalThis.fetch = async (input, init) => (new URL(input instanceof Request ? input.url : input).pathname === "/gateway/sessions/by-grant" ? Response.json({ sessions }) : await bucket(input, init));
    try {
      const recipients = sessions.map(({ grantId }) => ({ id: grantId, grantId }));
      const reached = async () => [...(await authorizeLiveRelay(w.env, { sender, accessToken: w.token, documentId, recipients })).recipients];
      assert.deepEqual(await reached(), isOpen ? ["gNew", "gOld"] : []);
      // While the workspace can't say, nobody who joined is closed out.
      w.object.store.members.rowGrants.everyAccount = () => null;
      assert.deepEqual(await reached(), ["gOld"]);
    } finally {
      globalThis.fetch = bucket;
    }
  }
}));

test("moving a note is no way round being held to view", () => {
  const rows = [{ token: "d-look", grantees: me("view") }, { token: "d-work", grantees: me("edit") }];
  const names = new Set(["@#d-look", "@#d-work", "@#d-work!edit"]);
  const outcome = (was, there, owner = false) => moveOutcome(was, there, rows, { owner, names });
  assert.equal(outcome("@#d-look", "@#d-work"), "MOVE_VIEW_ONLY");
  assert.equal(outcome("@#d-look", "@#d-look"), null, "a new name in the same folder");
  assert.equal(outcome("@#d-work", "@#d-look"), null);
  assert.equal(outcome("@#d-look", "@#d-work", true), null, "an owner's");
});

test("an editor named to edit may put it in the trash", { skip }, withBucket(async () => {
  const w = await named("editor", me("edit"));
  const trashed = await send(w, `/@${SLUG}/files/trash`, { path: SECRET });
  assert.equal(trashed.status, 200, JSON.stringify(await trashed.json()));
}));

test("a member named to edit changes that note, and nothing else", { skip }, withBucket(async () => {
  const w = await named("member", me("edit"));
  // A form's answers file would be a note of its own, which they may not make.
  const form = ["```form", "id: rsvp", "responses: areas/answers.md", "fields:", "  - { name: who, type: line }", "```", ""].join("\n");
  const seeded = await save(w, { path: SECRET, text: form, expectedEtag: (await open(w, SECRET)).body.etag });
  assert.deepEqual([seeded.status, seeded.body.code], [403, "INSUFFICIENT_ROLE"]);
  const unlock = await save(w, { path: SECRET, text: "# Open\n", unlock: true, expectedEtag: (await open(w, SECRET)).body.etag });
  assert.deepEqual([unlock.status, unlock.body.code], [403, "INSUFFICIENT_ROLE"], "a lock is an editor's to take off");
  const read = await open(w, SECRET);
  assert.equal(read.status, 200, JSON.stringify(read));
  const done = await save(w, { path: SECRET, text: "# Changed\n", expectedEtag: read.body.etag });
  assert.equal(done.status, 200, JSON.stringify(done));
  assert.equal((await open(w, SECRET)).body.text, "# Changed\n");
  assert.equal((await live(w, { path: SECRET, replacement: { expectedEtag: done.body.etag, text: "# Again\n" } })).status, 200);
  for (const path of ["areas/daniel-2.md", "areas/new.md", "todo.md"]) {
    assert.deepEqual(await save(w, { path, text: "# No\n" }), { status: 403, body: { error: "forbidden" } }, path);
    assert.equal((await live(w, { path, replacement: { expectedEtag: "e", text: "# No\n" } })).status, 403, path);
  }
}));

test("a member named to view reads and can't change; one not named sees nothing", { skip }, withBucket(async () => {
  const viewer = await named("member", me("view"));
  const read = await open(viewer, SECRET);
  assert.equal(read.status, 200);
  assert.equal((await save(viewer, { path: SECRET, text: "# No\n", expectedEtag: read.body.etag })).status, 403);
  const other = await named("member", [{ kind: "user", id: "uSomebody", role: "edit" }]);
  assert.notEqual((await open(other, SECRET)).status, 200);
  assert.equal((await save(other, { path: SECRET, text: "# No\n", expectedEtag: "e-secret" })).status, 403);
}));

test("an AI connection without the write scope never writes by a name", () => {
  const overrides = new Map([[SECRET, `@#${SECRET_ID}`]]);
  const session = (more) => ({ scope: "team", scopes: ["context:read"], actorClientId: "context_console", grantedGroups: new Set([`@#${SECRET_ID}`, `@#${SECRET_ID}!edit`]), ...more });
  assert.equal(mayEditNote(session(), SECRET, [], overrides), true);
  assert.equal(mayEditNote(session({ actorClientId: "an-ai" }), SECRET, [], overrides), false);
  assert.equal(mayEditNote(session({ actorClientId: "an-ai", scopes: ["context:read", "context:write"] }), SECRET, [], overrides), true);
});

test("a member named to edit a folder changes what is in it, and makes nothing new there", { skip }, withBucket(async () => {
  const KEY = "notes/0199a000-0000-7000-8000-000000000009.md";
  const w = await named("member", [], undefined, false, {
    access: [{ token: "fstaff000001", kind: "folder", path: "staff", base: "private", grantees: me("edit") }],
    world: {
      rows: [
        { id: "fstaff000001", path: "staff", kind: "folder", at: 5 },
        { id: "fnote0000001", path: "staff/plan.md", kind: "file", at: 6, storageKey: KEY, noteId: "0199a000-0000-7000-8000-000000000009", etag: "e9" },
      ],
      notes: { [KEY]: "# Plan\n" },
    },
  });
  const read = await open(w, "staff/plan.md");
  assert.equal((await save(w, { path: "staff/plan.md", text: "# Changed\n", expectedEtag: read.body.etag })).status, 200);
  for (const path of ["staff/new.md", "staff/new.csv", "staff/new.html"]) {
    const made = await save(w, { path, text: "id\n" });
    assert.deepEqual([made.status, made.body.code], [403, "INSUFFICIENT_ROLE"], path);
  }
}));
