/**
 * The notes an app is handed (`src/apps/callerNotes.js`): the caller's own and nothing wider, over an ordinary store.
 *
 * Sabotage, confirmed, each failing the test that names it: `stored` without `sees`; `conflict` always false; `seenAlike`
 * without the tier; a drawing's or a sealed note's text handed over; an opened drawing's held back; `create`, `holds` or the binding's `own` dropped.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { notesAs } from "../src/apps/callerNotes.js";
import { encryptNote, generateWorkspaceKey } from "../src/encryption.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

const FOLDERS = [{ prefix: "open", visibility: "team" }, { prefix: "shut", visibility: "private" }];
const RULES = FOLDERS.map(({ prefix, visibility }) => ({ prefix, vis: visibility }));
const SEALED = "---\ncontext_encryption: v1\n---\n";
const DRAWING = "---\nexcalidraw-plugin: parsed\n---\n# Excalidraw Data\n## Drawing\n```json\n{\"type\":\"excalidraw\",\"version\":2,\"elements\":[]}\n```\n";

function world(notes = {}) {
  let made = 0;
  const objects = new Map(Object.entries(notes).map(([path, text]) => [path, { etag: `first-${path.length}`, text }]));
  const base = {
    actor: { workspaceId: "ws_one", workspaceSlug: "example", name: "@wren" },
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    async get(key) {
      const found = objects.get(key);
      return found ? { etag: found.etag, text: async () => found.text, arrayBuffer: async () => new TextEncoder().encode(found.text).buffer } : null;
    },
    async put(key, value, { onlyIf } = {}) {
      const now = objects.get(key);
      if ((onlyIf?.absent && now) || (onlyIf?.etagMatches !== undefined && now?.etag !== onlyIf.etagMatches)) return null;
      objects.set(key, { etag: `e${(made += 1)}`, text: typeof value === "string" ? value : new TextDecoder().decode(value) });
      return { etag: objects.get(key).etag };
    },
    async delete(key) {
      objects.delete(key);
    },
    async list({ prefix = "" } = {}) {
      return { objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key, size: 1, uploaded: new Date(0), etag: objects.get(key).etag })), truncated: false };
    },
  };
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: FOLDERS, notes: [] },
    setAccess: async () => ({ ok: true, version: 2 }),
  });
  const as = (scope, own) => notesAs({ store, scope, rules: RULES, overrides: new PrivacyOverrides() }, own);
  return { objects, store, team: as("team"), owner: as("private"), as };
}

test("a note the caller may not see reads as one that isn't there, whole or as stored", async () => {
  const { team, owner } = world({ "shut/plan.md": "secret", "open/a.md": "hello" });
  for (const path of ["shut/plan.md", "open/missing.md"]) {
    assert.equal(await team.read(path), null, path);
    assert.equal(await team.stored(path), null, path);
  }
  assert.equal(team.sees("shut/plan.md"), false);
  assert.equal((await owner.read("shut/plan.md")).text, "secret");
  const read = await team.read("open/a.md");
  assert.deepEqual({ ...read, etag: typeof read.etag }, { path: "open/a.md", text: "hello", etag: "string", kind: null, sealed: false });
  assert.deepEqual(await team.stored("open/a.md"), { text: "hello", etag: read.etag, sealed: false });
});

test("a drawing says so and hands over no text to write back", async () => {
  const { team } = world({ "open/map.excalidraw.md": DRAWING });
  const read = await team.read("open/map.excalidraw.md");
  assert.equal(read.kind, "drawing");
  assert.equal(read.text, null);
});

test("a save answers as an ordinary save, and tells a conflict from any other refusal", async () => {
  const { team, objects } = world({ "open/a.md": "one" });
  const { etag } = await team.read("open/a.md");
  const saved = await team.save({ path: "open/a.md", text: "two", etag });
  assert.match(saved.answer.content[0].text, /^written: open\/a\.md/);
  assert.equal(objects.get("open/a.md").text, "two");

  const stale = await team.save({ path: "open/a.md", text: "three", etag });
  assert.equal(stale.conflict, true);
  assert.equal(stale.answer, undefined);
  const refused = await team.save({ path: "shut/new.md", text: "x" });
  assert.equal(refused.conflict, false);
  assert.ok(refused.problem);
  assert.equal(objects.get("open/a.md").text, "two");
  assert.equal(objects.has("shut/new.md"), false);
});

test("a new note never replaces one, and says what the app wants said", async () => {
  const { team, objects } = world({ "open/a.md": "one" });
  const there = await team.save({ path: "open/a.md", text: "two", create: true, exists: "conflict: it is there" });
  assert.deepEqual(there, { problem: "conflict: it is there", conflict: true });
  assert.ok((await team.save({ path: "open/b.md", text: "new", create: true })).answer);
  assert.equal(objects.get("open/a.md").text, "one");
  assert.equal(objects.get("open/b.md").text, "new");
});

test("a save the app's own test fails is not kept", async () => {
  const { team, objects } = world();
  const saved = await team.save({ path: "open/a.md", text: "no id", holds: (text) => text.includes("id:") });
  assert.ok(saved.problem);
  assert.equal(objects.has("open/a.md"), false);
});

test("a sealed note is said to be sealed and its text kept back", async () => {
  const { team } = world({ "open/s.csv": SEALED, "open/plain.csv": "id\n" });
  const kept = await team.stored("open/s.csv");
  assert.equal(kept.sealed, true);
  assert.equal(kept.text, null);
  assert.equal(team.sealed(SEALED), true);
  assert.equal((await team.stored("open/plain.csv")).sealed, false);
});

test("a sealed note the caller may open is read opened and marked, a drawing's too", async () => {
  const { objects, store, team } = world();
  const dataKey = generateWorkspaceKey();
  Object.defineProperty(store, "encryptionKey", { value: { current: "k1", keys: { k1: dataKey } } });
  for (const [path, text] of [["open/note.md", "---\nid: SUPA-9\n---\nhush\n"], ["open/map.excalidraw.md", DRAWING]]) {
    objects.set(path, { etag: "s1", text: await encryptNote(text, { workspaceId: "ws_one", workspaceKey: dataKey, keyId: "k1" }) });
    const read = await team.read(path);
    assert.deepEqual(read, { path, text, etag: read.etag, kind: null, sealed: true });
  }
});

test("two notes are seen alike only at one plain tier the caller may open", () => {
  const { team, owner } = world();
  assert.equal(team.seenAlike(["open/a.md", "open/b.md"], "team"), true);
  assert.equal(owner.seenAlike(["shut/a.md", "shut/b.md"], "private"), true);
  assert.equal(owner.seenAlike(["open/a.md", "shut/b.md"], "team"), false);
  assert.equal(team.seenAlike(["shut/a.md"], "private"), false, "not the caller's to open");
  assert.equal(owner.seenAlike(["open/a.md"], "group:design"), false);
});

test("a name taken by a note the caller can't see is taken, and `sees` says not to name it", async () => {
  const { team } = world({ "shut/plan.md": "secret" });
  const taken = await team.taken(["shut/plan.md", "open/free.md"]);
  assert.deepEqual([...taken], ["shut/plan.md"]);
  assert.equal(team.sees("shut/plan.md"), false);
});

test("what the binding says of its saves reaches every save, and the app can't see it", async () => {
  const { as } = world();
  const notes = as("team", { requirePrepared: () => false });
  assert.ok((await notes.save({ path: "open/a.md", text: "x" })).problem);
  assert.equal(Object.isFrozen(notes), true);
  assert.deepEqual(Object.keys(notes).sort(), ["answer", "read", "refuse", "save", "sealed", "seenAlike", "sees", "stored", "taken"]);
});
