/**
 * `POST /files/trash` and `/files/restore` (`src/live/fileOpsRoute.js`): the app's trash and restore, answered by
 * the workspace's object. The object is judged by the session's own clearance, never by the body; a workspace whose
 * notes are not in its object answers `not_object` without asking it; refusals keep the object's meaning.
 *
 * Sabotage, each expected to fail a case here: take the scope from the body, drop the home check, drop the write
 * scope check, or let an unknown body key through.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { FILE_OP_PATHS, handleFileOp } from "../src/live/fileOpsRoute.js";
import { isTransportPath } from "../src/origin.js";
import { SCOPE_READ, SCOPE_WRITE } from "../src/session.js";

const session = { scope: "team", grantedGroups: new Set(["@design"]), actorUserId: "user_1", scopes: [SCOPE_READ, SCOPE_WRITE] };

function storeWith(answer, { home = "object", behind = false } = {}) {
  const calls = [];
  const client = {
    write: {
      trash: async (body) => (calls.push({ op: "trash", body }), typeof answer === "function" ? answer(body) : answer),
      restore: async (body) => (calls.push({ op: "restore", body }), typeof answer === "function" ? answer(body) : answer),
      move: async (body) => (calls.push({ op: "move", body }), typeof answer === "function" ? answer(body) : answer),
    },
  };
  return { calls, store: { objectReading: { client, home, behind } } };
}

const post = (path, body) =>
  new Request(`https://gateway.example${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("both routes are origin-checked", () => {
  for (const path of FILE_OP_PATHS) assert.equal(isTransportPath(path), true, path);
});

test("a trash is answered by the object, judged by the session's clearance", async () => {
  const { calls, store } = storeWith({ ok: true, to: ".context/trash/2026-11-03T03-00-00-000Z/plans/a.md", count: 1, at: 5 });
  const response = await handleFileOp(post("/files/trash", { path: "plans/a.md", expectedEtag: "e1" }), "/files/trash", store, session);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    kind: "moved",
    from: "plans/a.md",
    to: ".context/trash/2026-11-03T03-00-00-000Z/plans/a.md",
    paths: [".context/trash/2026-11-03T03-00-00-000Z/plans/a.md"],
  });
  assert.deepEqual(calls, [{ op: "trash", body: { path: "plans/a.md", expectedEtag: "e1", scope: "team", groups: ["@design"], userId: "user_1" } }]);
});

test("a restore is answered by the object", async () => {
  const from = ".context/trash/2026-11-03T03-00-00-000Z/plans/a.md";
  const { calls, store } = storeWith({ ok: true, count: 1, at: 6 });
  const response = await handleFileOp(post("/files/restore", { from, to: "plans/a.md" }), "/files/restore", store, session);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { kind: "moved", from, to: "plans/a.md", paths: ["plans/a.md"] });
  assert.equal(calls[0].op, "restore");
  assert.equal(calls[0].body.scope, "team");
});

test("the body cannot name the caller's clearance", async () => {
  const { calls, store } = storeWith({ ok: true, to: "x", count: 1, at: 1 });
  for (const extra of [{ scope: "private" }, { groups: ["owners"] }, { userId: "user_owner" }]) {
    const response = await handleFileOp(post("/files/trash", { path: "plans/a.md", ...extra }), "/files/trash", store, session);
    assert.equal(response.status, 400, JSON.stringify(extra));
  }
  assert.equal(calls.length, 0);
});

test("a workspace not served by its object answers not_object and never asks it", async () => {
  for (const options of [{ home: "bucket" }, { home: "dual" }, { home: "object", behind: true }]) {
    const { calls, store } = storeWith({ ok: true, to: "x", count: 1, at: 1 }, options);
    const response = await handleFileOp(post("/files/trash", { path: "plans/a.md" }), "/files/trash", store, session);
    assert.equal(response.status, 409, JSON.stringify(options));
    assert.deepEqual(await response.json(), { error: "not_object" });
    assert.equal(calls.length, 0);
  }
  const response = await handleFileOp(post("/files/trash", { path: "plans/a.md" }), "/files/trash", {}, session);
  assert.equal(response.status, 409);
});

test("a session without write is refused before anything is read", async () => {
  const { calls, store } = storeWith({ ok: true, to: "x", count: 1, at: 1 });
  const reader = { ...session, scopes: [SCOPE_READ] };
  const response = await handleFileOp(post("/files/trash", { path: "plans/a.md" }), "/files/trash", store, reader);
  assert.equal(response.status, 403);
  assert.equal(calls.length, 0);
});

test("refusals keep their meaning, and a hidden path reads as a missing one", async () => {
  const cases = [
    [{ ok: false, code: "NOT_FOUND" }, 404, { error: "not_found" }],
    [{ ok: false, code: "HIDDEN" }, 404, { error: "not_found" }],
    [{ ok: false, code: "CHANGED", currentEtag: "e2" }, 409, { error: "changed", currentEtag: "e2" }],
    [{ ok: false, code: "TAKEN" }, 409, { error: "taken" }],
    [{ ok: false, code: "ARCHIVE_STAYS" }, 409, { error: "protected" }],
    [{ ok: false, code: "MOVE_NOT_ALLOWED" }, 403, { error: "move_not_allowed" }],
    [{ ok: false, code: "INVALID" }, 400, { error: "invalid_path" }],
    [{ error: "refused", message: "a trash names its path" }, 503, { error: "unavailable" }],
    [{ ok: false, code: "MIRROR_PENDING" }, 503, { error: "mirror_pending" }],
  ];
  for (const [answer, status, body] of cases) {
    const { store } = storeWith(answer);
    const response = await handleFileOp(post("/files/trash", { path: "plans/a.md" }), "/files/trash", store, session);
    assert.equal(response.status, status, JSON.stringify(answer));
    assert.deepEqual(await response.json(), body);
  }
});

test("bad bodies are refused without asking the object", async () => {
  const { calls, store } = storeWith({ ok: true, to: "x", count: 1, at: 1 });
  const bad = [
    ["/files/trash", {}],
    ["/files/trash", { path: "" }],
    ["/files/trash", { path: "a\u0000b" }],
    ["/files/trash", { path: "x".repeat(2000) }],
    ["/files/trash", { path: "a.md", expectedEtag: 5 }],
    ["/files/restore", { from: ".context/trash/s/a.md" }],
    ["/files/restore", { from: ".context/trash/s/a.md", to: "a.md", extra: 1 }],
  ];
  for (const [path, body] of bad) {
    const response = await handleFileOp(post(path, body), path, store, session);
    assert.equal(response.status, 400, JSON.stringify(body));
  }
  const notJson = new Request("https://gateway.example/files/trash", { method: "POST", body: "nope" });
  assert.equal((await handleFileOp(notJson, "/files/trash", store, session)).status, 400);
  const get = new Request("https://gateway.example/files/trash", { method: "GET" });
  assert.equal((await handleFileOp(get, "/files/trash", store, session)).status, 405);
  assert.equal(calls.length, 0);
});

test("a move is answered by the object, and one it cannot decide yet says to try again", async () => {
  const { calls, store } = storeWith({ ok: true, from: "plans/a.md", to: "plans/b.md", count: 1, at: 7, etag: "e9" });
  const response = await handleFileOp(post("/files/move", { from: "plans/a.md", to: "plans/b.md", expectedEtag: "e9" }), "/files/move", store, session);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { kind: "moved", from: "plans/a.md", to: "plans/b.md", paths: ["plans/b.md"], etag: "e9" });
  assert.deepEqual(calls, [{ op: "move", body: { from: "plans/a.md", to: "plans/b.md", expectedEtag: "e9", scope: "team", groups: ["@design"], userId: "user_1" } }]);

  for (const code of ["NOT_READY", "UNKEYED"]) {
    const early = storeWith({ ok: false, code });
    const answer = await handleFileOp(post("/files/move", { from: "plans/a.md", to: "plans/b.md" }), "/files/move", early.store, session);
    assert.equal(answer.status, 503, code);
    assert.deepEqual(await answer.json(), { error: "unavailable" }, code);
  }
});

test("a move cannot ask for a hidden move or name the caller", async () => {
  const { calls, store } = storeWith({ ok: true, count: 1, at: 1 });
  for (const extra of [{ trash: true }, { scope: "private" }, { userId: "user_owner" }]) {
    const response = await handleFileOp(post("/files/move", { from: "a.md", to: "b.md", ...extra }), "/files/move", store, session);
    assert.equal(response.status, 400, JSON.stringify(extra));
  }
  assert.equal(calls.length, 0);
});

test("the whole-folder rollback switch rides only on a move, from the session's flags", async () => {
  const { calls, store } = storeWith(() => ({ ok: true, from: "a", to: "b", count: 1, at: 1 }));
  const on = { ...session, flags: ["files.whole-folder-moves"] };
  await handleFileOp(post("/files/move", { from: "a", to: "b" }), "/files/move", store, on);
  await handleFileOp(post("/files/trash", { path: "a" }), "/files/trash", store, on);
  await handleFileOp(post("/files/move", { from: "a", to: "b" }), "/files/move", store, session);
  assert.equal(calls[0].body.wholeFolder, true);
  assert.equal("wholeFolder" in calls[1].body, false);
  assert.equal("wholeFolder" in calls[2].body, false);
});

test("only an owner moves, trashes, restores or copies the bots daily total", async () => {
  const editor = { ...session, role: "editor" };
  const owner = { ...session, role: "owner" };
  for (const [path, body] of [
    ["/files/trash", { path: "bots/about.md" }],
    ["/files/duplicate", { path: "bots/about.md" }],
    ["/files/copy", { from: "notes/x.md", to: "bots/about.md" }],
    ["/files/move", { from: "bots/about.md", to: "notes/x.md" }],
    ["/files/move", { from: "notes/x.md", to: "bots//about.md" }],
    ["/files/move", { from: "bots", to: "notes/bots" }],
    ["/files/restore", { from: ".context/trash/x/bots/about.md", to: "bots/about.md" }],
  ]) {
    const { calls, store } = storeWith({ ok: true, to: "x", count: 1, at: 1 });
    const refused = await handleFileOp(post(path, body), path, store, editor);
    assert.equal(refused.status, 403, path + " " + JSON.stringify(body));
    assert.equal((await refused.json()).code, "OWNER_ONLY");
    assert.equal(calls.length, 0);
    const allowed = await handleFileOp(post(path, body), path, storeWith({ ok: true, to: "x", count: 1, at: 1 }).store, owner);
    assert.notEqual(allowed.status, 403, path);
  }
});

for (const [role, told] of [["owner", /^The original page is still private\. To share it, open archive\/pages\/plans\/a\.page\.md$/], ["editor", /^The original page is still private\. An owner can share it\.$/]]) {
  test(`a restore tells ${role === "owner" ? "an owner" : "an editor"} the note's original is still private`, async () => {
    const { store } = storeWith({ ok: true, count: 1, at: 5 });
    const asked = [];
    store.objectReading.client.originalsDue = () => false;
    store.objectReading.client.write.originals = async (body) => (asked.push(body), { ok: true, closed: ["archive/pages/plans/a.page.md"] });
    const response = await handleFileOp(post("/files/restore", { from: ".context/trash/s/plans/a.md", to: "plans/a.md" }), "/files/restore", store, { ...session, role });
    const { said } = await response.json();
    assert.deepEqual(asked, [{ note: "plans/a.md" }]);
    assert.match(said, told);
    if (role !== "owner") assert.doesNotMatch(said, /archive\//, "its name is an owner's to know");
  });
}

test("a trash or move says where an original stayed open, and says nothing where none did", async () => {
  for (const due of [true, false]) {
    const { store } = storeWith({ ok: true, to: ".context/trash/s/plans/a.md", count: 1, at: 5 });
    store.objectReading.client.originalsDue = () => due;
    store.objectReading.client.write.originals = async () => ({ ok: true, originals: 1, paths: ["archive/pages/plans/a.page.md"] });
    const { said } = await (await handleFileOp(post("/files/trash", { path: "plans/a.md" }), "/files/trash", store, { ...session, role: "owner" })).json();
    if (due) assert.match(said, /couldn't be made private with its note\. Make it private: archive/);
    else assert.equal(said, undefined);
  }
});

test("a restore says when the original could not be checked after", async () => {
  for (const answer of [async () => { throw new Error("busy"); }, async () => ({ ok: false, code: "NOT_READY" })]) {
    const { store } = storeWith({ ok: true, count: 1, at: 5 });
    store.objectReading.client.write.originals = answer;
    const response = await handleFileOp(post("/files/restore", { from: ".context/trash/s/plans/a.md", to: "plans/a.md" }), "/files/restore", store, session);
    assert.equal(response.status, 200);
    assert.match((await response.json()).said, /could not be checked just now/);
  }
});
