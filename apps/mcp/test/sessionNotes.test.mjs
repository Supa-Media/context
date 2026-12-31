/**
 * What an app gets for work in a session's own name (`src/apps/sessionNotes.js`).
 *
 * Sabotage, confirmed: any one check dropped from `inPerson`, a read of a moved or hidden note let through, or a save
 * taken as done because it is no error, each fails the test that names it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { LAB_SANDBOX_KEY } from "../src/labSandbox/policy.js";
import { sessionNotes } from "../src/apps/sessionNotes.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";

const SESSION = { workspaceId: "ws", actorUserId: "u", grantId: "g", actorClientId: "c", scope: "team", scopes: ["context:read", "context:write"] };
const ACTOR = { workspaceId: "ws", userId: "u", grantId: "g", clientId: "c" };
const notesOf = ({ actor = {}, session = {}, env, answer, own } = {}) => {
  const calls = [];
  const files = { "open/a.csv": "id\n", "shut/b.csv": "id\n" };
  const store = withPrivacyAuthority({
    actor: { ...ACTOR, ...actor }, env,
    head: async (path) => (files[path] ? { etag: "e1", size: 3 } : null),
    get: async (path) => (files[path] ? { etag: "e1", size: 3, text: async () => files[path] } : null),
  }, { rules: { etag: "r", accessVersion: 1, folders: [{ prefix: "open", visibility: "team" }, { prefix: "shut", visibility: "private" }], notes: [] } });
  const notes = sessionNotes(store, { ...SESSION, ...session }, async (...call) => (calls.push(call), answer), own);
  return { notes, calls };
};
const said = (text, isError) => ({ content: [{ text }], ...(isError ? { isError } : {}) });

test("only a person's own live grant here is in person, and only a writer may change anything", () => {
  assert.equal(notesOf().notes.inPerson(), true);
  assert.equal(notesOf().notes.inPerson(true), true);
  for (const change of [
    { actor: { workspaceId: "other" } }, { actor: { userId: "other" } }, { actor: { grantId: "other" } }, { actor: { clientId: "other" } },
    { session: { workspaceId: undefined }, actor: { workspaceId: undefined } }, { session: { actorUserId: undefined }, actor: { userId: undefined } },
    { session: { grantId: undefined }, actor: { grantId: undefined } }, { session: { actorClientId: undefined }, actor: { clientId: undefined } },
    { session: { helper: { id: "h" } } }, { session: { texChatId: "t" } }, { session: { labSandbox: {} } }, { session: { scopes: [] } }, { env: { [LAB_SANDBOX_KEY]: { record() {} } } },
  ]) assert.equal(notesOf(change).notes.inPerson(), false, JSON.stringify(change));
  assert.equal(notesOf().notes.test, false);
  assert.equal(notesOf({ session: { labSandbox: {} } }).notes.test, true);
  assert.equal(notesOf({ env: { [LAB_SANDBOX_KEY]: { record() {} } } }).notes.test, true);
  const reader = notesOf({ session: { scopes: ["context:read"] } }).notes;
  assert.equal(reader.inPerson(), true);
  assert.equal(reader.inPerson(true), false);
});

test("a note the session can't see reads as one that isn't there, by either read", async () => {
  const { notes } = notesOf();
  for (const stored of [false, true]) {
    assert.deepEqual(await notes.read("open/a.csv", { stored }), { path: "open/a.csv", text: "id\n", etag: "e1" });
    assert.equal(await notes.read("shut/b.csv", { stored }), null);
    assert.equal(await notes.read("open/none.csv", { stored }), null);
  }
});

test("a save is the session's own call, marked as the binding says, and done only when that note was written", async () => {
  const asked = { path: "open/a.csv", rows: [{ id: "x" }], etag: "e1", summary: "why" };
  const { notes, calls } = notesOf({ answer: said("path: open/a.csv\netag: e2\nrows: 1\n\nupdated 1."), own: { closesPlanning: true } });
  assert.deepEqual(await notes.save(asked), { saved: true, conflict: false, refused: false });
  assert.deepEqual(calls[0][0], { name: "write_note", arguments: { path: "open/a.csv", rows: asked.rows, expected_etag: "e1", summary: "why" } });
  assert.deepEqual(calls[0][3], { legacy: true, closesPlanning: true });
  const whole = notesOf({ answer: said("written: open/a.csv (etag e2)") });
  assert.equal((await whole.notes.save({ path: "open/a.csv", text: "id\n", etag: "e1" })).saved, true);
  assert.deepEqual(whole.calls[0][0].arguments, { path: "open/a.csv", content: "id\n", expected_etag: "e1" });
  assert.deepEqual(await notesOf({ answer: said("conflict: it changed", true) }).notes.save(asked), { saved: false, conflict: true, refused: false });
  for (const answer of [undefined, said("held for a yes"), said("path: open/other.csv\netag: e2"), said("path: open/a.csv\netag: e2", true)]) {
    assert.deepEqual(await notesOf({ answer }).notes.save(asked), { saved: false, conflict: false, refused: true });
  }
});
