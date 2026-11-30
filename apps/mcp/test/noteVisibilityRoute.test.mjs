// `POST /files/visibility` (src/live/noteVisibilityRoute.js): the app's note visibility, answered by the workspace's
// object. Proves: the flag, the first-party client, the owner's role and the write scope are each checked before the
// object is asked; the body names only path, visibility and the two flags, and the actor the object sees is the
// session's, never the body's; the object's refusals keep their meaning (DEFER and friends are 409 `not_object`,
// FORBIDDEN is 403, anything else 503); a workspace not served by its object never asks it.
//
// Sabotage, expected to fail a case here: take the actor from the body, drop the owner check, or drop the flag check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleNoteVisibility, NOTE_VISIBILITY_PATH } from "../src/live/noteVisibilityRoute.js";
import { isTransportPath } from "../src/origin.js";
import { SCOPE_READ, SCOPE_WRITE } from "../src/session.js";

const FLAG = "notes.app-visibility-in-objects";
const OWNER = { scopes: [SCOPE_READ, SCOPE_WRITE], role: "owner", actorClientId: "context_console", actorUserId: "user_1", flags: [FLAG] };

function storeWith(answer, { home = "object", behind = false } = {}) {
  const calls = [];
  const client = {
    write: {
      noteVisibility: async (body) => {
        calls.push(body);
        if (answer instanceof Error) throw answer;
        return typeof answer === "function" ? answer(body) : answer;
      },
    },
  };
  return { calls, store: { objectReading: { client, home, behind } } };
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
    { path: "projects/plan.md", visibility: "private", actor: { role: "owner", userId: "user_1", clientId: "context_console" } },
  ]);
});

test("members and accounts are sent only when asked for; a session without a user id sends none", async () => {
  const { calls, store } = storeWith(OK);
  await handleNoteVisibility(post({ ...BODY, members: true }), store, OWNER);
  await handleNoteVisibility(post({ path: "projects/plan.md", visibility: "team", accounts: false }), store, { ...OWNER, actorUserId: undefined });
  assert.equal(calls[0].members, true);
  assert.equal(calls[0].accounts, undefined);
  assert.equal(calls[1].accounts, undefined, "false is not sent");
  assert.equal(calls[1].actor.userId, undefined);
});

test("the body cannot name the actor, the role or the workspace", async () => {
  const { calls, store } = storeWith(OK);
  for (const extra of [{ actor: { role: "owner", userId: "user_2" } }, { role: "owner" }, { userId: "user_2" }, { workspaceId: "ws_two" }, { scope: "private" }]) {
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

test("with the flag off the answer is not_object, and the object is never asked", async () => {
  const { calls, store } = storeWith(OK);
  const response = await handleNoteVisibility(post(BODY), store, { ...OWNER, flags: [] });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "not_object" });
  assert.equal(calls.length, 0);
});

test("a workspace not served by its object answers not_object and never asks it", async () => {
  for (const options of [{ home: "bucket" }, { home: "dual" }, { home: "object", behind: true }]) {
    const { calls, store } = storeWith(OK, options);
    const response = await handleNoteVisibility(post(BODY), store, OWNER);
    assert.equal(response.status, 409, JSON.stringify(options));
    assert.deepEqual(await response.json(), { error: "not_object" });
    assert.equal(calls.length, 0);
  }
  assert.equal((await handleNoteVisibility(post(BODY), {}, OWNER)).status, 409);
});

test("the object's DEFER, NOT_READY, NO_ROW and UNKEYED answers are not_object for the app to send to Convex", async () => {
  for (const code of ["DEFER", "NOT_READY", "NO_ROW", "UNKEYED"]) {
    const { store } = storeWith({ ok: false, code });
    const response = await handleNoteVisibility(post(BODY), store, OWNER);
    assert.equal(response.status, 409, code);
    assert.deepEqual(await response.json(), { error: "not_object" });
  }
});

test("the object's FORBIDDEN is 403 forbidden", async () => {
  const { store } = storeWith({ ok: false, code: "FORBIDDEN" });
  const response = await handleNoteVisibility(post(BODY), store, OWNER);
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "forbidden" });
});

test("anything else the object says, or a throw, is 503 unavailable", async () => {
  for (const answer of [{ ok: false, code: "INVALID" }, { ok: false, code: "CONFLICT" }, { error: "refused", message: "x" }, new Error("object down")]) {
    const { store } = storeWith(answer);
    const response = await handleNoteVisibility(post(BODY), store, OWNER);
    assert.equal(response.status, 503, JSON.stringify(answer));
    assert.deepEqual(await response.json(), { error: "unavailable" });
  }
});
