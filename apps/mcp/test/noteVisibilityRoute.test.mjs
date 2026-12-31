// `POST /files/visibility` (src/live/noteVisibilityRoute.js): the app changing who can see a note or a folder, answered
// by the workspace's object and by nothing else. Proves: the first-party client, the owner's role and the write scope
// are each checked before the object is asked; the body names only its own fields, and the actor the object sees is the
// session's, never the body's; names the object can't place are asked of the control plane once and the change sent
// again; each refusal keeps its own answer; a workspace its object doesn't serve is 503, never sent elsewhere.
//
// Sabotage, each confirmed to fail a case here: drop the client check, drop the owner check, or send the change on when
// the control plane didn't answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleNoteVisibility, NOTE_VISIBILITY_PATH } from "../src/live/noteVisibilityRoute.js";
import { accessRowFingerprint } from "../../../packages/shared/src/accessRowFingerprint.cjs";
import { isTransportPath } from "../src/origin.js";
import { SCOPE_READ, SCOPE_WRITE } from "../src/session.js";

const OWNER = { scopes: [SCOPE_READ, SCOPE_WRITE], role: "owner", actorClientId: "context_console", actorUserId: "user_1", workspaceKind: "shared" };

function storeWith(answer, { home = "object", behind = false, resolveHandles = null } = {}) {
  const calls = [];
  const client = {
    write: {
      sharing: async (body) => {
        calls.push(body);
        if (answer instanceof Error) throw answer;
        return typeof answer === "function" ? answer(body) : answer;
      },
    },
  };
  return { calls, store: { objectReading: { client, home, behind }, resolveHandles } };
}

const post = (body) =>
  new Request(`https://gateway.example${NOTE_VISIBILITY_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const OK = { ok: true, version: 6, path: "projects/plan.md", visibility: "private", inherited: "team", exception: true };
const BODY = { path: "projects/plan.md", visibility: "private" };

test("the path is origin-checked: a page on another origin cannot change a note's visibility", () => {
  assert.equal(NOTE_VISIBILITY_PATH, "/files/visibility");
  assert.equal(isTransportPath(NOTE_VISIBILITY_PATH), true);
});

test("an ok answer is 200 with the shape the app reads, and the object is sent the session's actor and no workspace", async () => {
  const { calls, store } = storeWith(OK);
  const response = await handleNoteVisibility(post(BODY), store, OWNER);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { kind: "visibility", path: "projects/plan.md", visibility: "private", inherited: "team", exception: true });
  assert.deepEqual(calls, [
    { path: "projects/plan.md", kind: "file", visibility: "private", workspaceKind: "shared", actor: { role: "owner", userId: "user_1", clientId: "context_console" } },
  ]);
});

test("members and accounts are sent only when asked for; a session without a user id is refused", async () => {
  const { calls, store } = storeWith(OK);
  await handleNoteVisibility(post({ ...BODY, members: true }), store, OWNER);
  await handleNoteVisibility(post({ path: "projects/plan.md", visibility: "team", accounts: false }), store, OWNER);
  assert.equal(calls[0].members, true);
  assert.equal(calls[0].accounts, undefined);
  assert.equal(calls[1].accounts, undefined, "false is not sent");
  assert.equal((await handleNoteVisibility(post(BODY), store, { ...OWNER, actorUserId: undefined })).status, 403);
  assert.equal(calls.length, 2);
});

test("the body cannot name the actor, the role or the workspace", async () => {
  const { calls, store } = storeWith(OK);
  for (const extra of [{ actor: { role: "owner", userId: "user_2" } }, { role: "owner" }, { userId: "user_2" }, { workspaceId: "ws_two" }, { scope: "private" }, { workspaceKind: "shared" }, { resolved: [] }]) {
    const response = await handleNoteVisibility(post({ ...BODY, ...extra }), store, OWNER);
    assert.equal(response.status, 400, JSON.stringify(extra));
    assert.deepEqual(await response.json(), { error: "invalid_request" });
  }
  assert.equal(calls.length, 0);
});

test("the caller must be the first-party console, hold the write scope and be an owner, before anything is read", async () => {
  const { calls, store } = storeWith(OK);
  assert.equal((await handleNoteVisibility(post(BODY), store, { ...OWNER, actorClientId: "claude_ai" })).status, 403);
  assert.equal((await handleNoteVisibility(post(BODY), store, { ...OWNER, scopes: [SCOPE_READ] })).status, 403);
  assert.equal((await handleNoteVisibility(post(BODY), store, { ...OWNER, role: "editor" })).status, 403);
  assert.equal((await handleNoteVisibility(post(BODY), store, { ...OWNER, role: "member" })).status, 403);
  assert.equal(calls.length, 0);
});

test("only POST is served", async () => {
  const { calls, store } = storeWith(OK);
  const get = new Request(`https://gateway.example${NOTE_VISIBILITY_PATH}`, { method: "GET" });
  assert.equal((await handleNoteVisibility(get, store, OWNER)).status, 405);
  assert.equal(calls.length, 0);
});

test("a body that is not an object, or names a bad path or a bad flag, is refused without asking the object", async () => {
  const { calls, store } = storeWith(OK);
  const bad = [
    [1, 2],
    {},
    { path: "", visibility: "private" },
    { path: "a\u0000b.md", visibility: "private" },
    { path: "x".repeat(1025) + ".md", visibility: "private" },
    { path: "projects/plan.md", visibility: "public" },
    { path: "projects/plan.md", visibility: "private", members: "yes" },
    { path: "projects/plan.md", visibility: "private", accounts: 1 },
  ];
  for (const body of bad) {
    const response = await handleNoteVisibility(post(body), store, OWNER);
    assert.equal(response.status, 400, JSON.stringify(body).slice(0, 80));
    assert.deepEqual(await response.json(), { error: "invalid_request" });
  }
  const notJson = new Request(`https://gateway.example${NOTE_VISIBILITY_PATH}`, { method: "POST", body: "nope" });
  assert.equal((await handleNoteVisibility(notJson, store, OWNER)).status, 400);
  assert.equal(calls.length, 0);
});

test("members with team, accounts with private, and both flags together are invalid, the way Convex refuses them", async () => {
  const { calls, store } = storeWith(OK);
  for (const body of [
    { path: "projects/plan.md", visibility: "team", members: true },
    { path: "projects/plan.md", visibility: "private", accounts: true },
    { path: "projects/plan.md", visibility: "team", members: true, accounts: true },
  ]) {
    const response = await handleNoteVisibility(post(body), store, OWNER);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.deepEqual(await response.json(), { error: "invalid" });
  }
  assert.equal(calls.length, 0);
});

test("a path that takes no own visibility is path_invalid; tex/history.ledger.json is the one exception", async () => {
  const { calls, store } = storeWith(OK);
  for (const path of ["pictures/a.png", "projects/data.pdf", "projects"]) {
    const response = await handleNoteVisibility(post({ path, visibility: "private" }), store, OWNER);
    assert.equal(response.status, 400, path);
    assert.deepEqual(await response.json(), { error: "path_invalid" });
  }
  assert.equal(calls.length, 0);
  const ledgerStore = storeWith({ ...OK, path: "tex/history.ledger.json" });
  const ledger = await handleNoteVisibility(post({ path: "tex/history.ledger.json", visibility: "private" }), ledgerStore.store, OWNER);
  assert.equal(ledger.status, 200);
});

test("a folder takes a tier; a file of any kind takes a list; plumbing takes neither", async () => {
  const { calls, store } = storeWith(OK);
  assert.equal((await handleNoteVisibility(post({ path: "projects", kind: "folder", visibility: "team" }), store, OWNER)).status, 200);
  assert.equal((await handleNoteVisibility(post({ path: "pictures/a.png", grantees: [] }), store, OWNER)).status, 200);
  assert.deepEqual(calls.map(({ kind, grantees }) => [kind, grantees]), [["folder", undefined], ["file", []]]);
  for (const body of [{ path: ".context", kind: "folder", visibility: "team" }, { path: ".context/a.md", grantees: [] }]) {
    assert.deepEqual(await (await handleNoteVisibility(post(body), store, OWNER)).json(), { error: "path_invalid" });
  }
  assert.equal(calls.length, 2);
});

const PEOPLE = [{ handle: "@ada", role: "view" }, { userId: "user_2", role: "edit" }];

test("a list goes to the object whole, and answers with the row's version", async () => {
  const { calls, store } = storeWith({ ok: true, version: 9, path: "projects/plan.md" });
  const row = accessRowFingerprint(null, []);
  const response = await handleNoteVisibility(post({ path: "projects/plan.md", grantees: PEOPLE, base: "team", expectedRow: row }), store, OWNER);
  assert.deepEqual(await response.json(), { kind: "sharing", path: "projects/plan.md", version: 9 });
  assert.deepEqual([calls[0].grantees, calls[0].base, calls[0].expectedRow], [PEOPLE, "team", row]);
  for (const extra of [{ grantees: "ada" }, { grantees: [null] }, { base: "public" }, { expectedVersion: 8 }, { expectedRow: "x" }, { visibility: "team" }, { actor: {} }, { resolved: [] }]) {
    const refused = await handleNoteVisibility(post({ path: "projects/plan.md", grantees: PEOPLE, ...extra }), store, OWNER);
    assert.equal(refused.status, 400, JSON.stringify(extra));
  }
  assert.equal(calls.length, 1);
});

test("names the object can't place are asked for once, and the same change is sent again with the answer", async () => {
  const resolved = [{ handle: "@ada", grantee: { kind: "user", id: "user_3" } }, { handle: "user_2", grantee: null }];
  const asked = [];
  const { calls, store } = storeWith((body) => (body.resolved ? { ok: false, code: "GRANTEE_NOT_FOUND" } : { ok: false, code: "RESOLVE", handles: ["@ada"], users: ["user_2"] }), {
    resolveHandles: async (...names) => (asked.push(names), { ok: true, resolved }),
  });
  const response = await handleNoteVisibility(post({ path: "projects/plan.md", grantees: PEOPLE }), store, OWNER);
  assert.deepEqual([response.status, await response.json()], [422, { error: "grantee_not_found" }]);
  assert.deepEqual(asked, [[["@ada"], ["user_2"]]]);
  assert.deepEqual(calls.map((call) => call.resolved), [undefined, resolved]);
});

test("a control plane that doesn't say who they are leaves nothing written", async () => {
  for (const resolveHandles of [null, async () => ({ ok: false }), async () => { throw new Error("down"); }]) {
    const { calls, store } = storeWith({ ok: false, code: "RESOLVE", handles: ["@ada"], users: [] }, { resolveHandles });
    assert.equal((await handleNoteVisibility(post({ path: "projects/plan.md", grantees: PEOPLE }), store, OWNER)).status, 503);
    assert.equal(calls.length, 1);
  }
});

test("a workspace not served by its object is unavailable, and never asked", async () => {
  for (const options of [{ home: "bucket" }, { home: "dual" }, { home: "object", behind: true }]) {
    const { calls, store } = storeWith(OK, options);
    const response = await handleNoteVisibility(post(BODY), store, OWNER);
    assert.equal(response.status, 503, JSON.stringify(options));
    assert.deepEqual(await response.json(), { error: "unavailable" });
    assert.equal(calls.length, 0);
  }
  assert.equal((await handleNoteVisibility(post(BODY), {}, OWNER)).status, 503);
});

test("each refusal of the object's keeps its own answer", async () => {
  for (const [code, status] of [["FORBIDDEN", 403], ["NOT_FOUND", 404], ["GRANTEE_NOT_FOUND", 422], ["INVALID", 400], ["CONFLICT", 409]]) {
    const { store } = storeWith({ ok: false, code });
    const response = await handleNoteVisibility(post(BODY), store, OWNER);
    assert.deepEqual([response.status, await response.json()], [status, { error: code.toLowerCase() }]);
  }
});

test("anything else the object says, or a throw, is 503 unavailable", async () => {
  for (const answer of [{ ok: false, code: "NOT_READY" }, { ok: false, code: "toString" }, { error: "refused", message: "x" }, new Error("object down")]) {
    const { store } = storeWith(answer);
    const response = await handleNoteVisibility(post(BODY), store, OWNER);
    assert.equal(response.status, 503, JSON.stringify(answer));
    assert.deepEqual(await response.json(), { error: "unavailable" });
  }
});
