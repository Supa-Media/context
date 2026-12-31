/**
 * What an app gets for work behind a save (`src/apps/workspaceNotes.js`).
 *
 * Sabotage, confirmed, each failing the test that names it: `beside` answering for a wider file; the pin dropped, or
 * written after the text; `mayCopy` without the team rule or without `canSee`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { workspaceNotes } from "../src/apps/workspaceNotes.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";

const APP = { id: "example", permissions: ["notes.write"] };
const RULES = [{ prefix: "open", vis: "team" }, { prefix: "shut", vis: "private" }];

function world(scope = "private") {
  const did = [];
  const objects = new Map();
  const store = withPrivacyAuthority({
    actor: { workspaceId: "ws_one", workspaceSlug: "example", name: "Wren" },
    get: async (path) => objects.get(path) ?? null,
    async put(path, text, { onlyIf, tier }) {
      did.push(["put", path, tier]);
      if (onlyIf?.absent && objects.has(path)) return null;
      objects.set(path, text);
      return { etag: "e1" };
    },
  }, {
    rules: { etag: "rows-v1", accessVersion: 1, folders: RULES.map(({ prefix, vis }) => ({ prefix, visibility: vis })), notes: [] },
    setAccess: async (asked) => (did.push(["access", JSON.stringify(asked)]), { ok: true, version: 2 }),
  });
  return { did, objects, store, notes: workspaceNotes(store, APP, { scope, rules: RULES, overrides: new PrivacyOverrides() }) };
}

test("a file beside a note is seen as its folder is, and one already there is left", async () => {
  const { notes, did } = world();
  const beside = notes.beside("open/x/list.csv", { path: "open/x/about.md" });
  assert.equal(await beside.create("a"), true);
  assert.equal(await beside.create("b"), false);
  assert.deepEqual(did, [["put", "open/x/list.csv", "team"], ["put", "open/x/list.csv", "team"]]);
});

test("beside a private note in a team folder the row is made private before the text lands", async () => {
  const { notes, did } = world();
  await notes.beside("open/x/list.csv", { path: "open/x/about.md", tier: "private" }).create("a");
  assert.equal(did.length, 2);
  assert.equal(did[0][0], "access");
  assert.match(did[0][1], /open\/x\/list\.csv.*private|private.*open\/x\/list\.csv/);
  assert.deepEqual(did[1], ["put", "open/x/list.csv", "private"]);
});

test("no file is made where it would be seen more widely, or another way, than its note", () => {
  const { notes, store } = world();
  assert.equal(notes.beside("shut/x/list.csv", { path: "shut/x/about.md", tier: "team" }), null);
  assert.equal(notes.beside("open/x/list.csv", { path: "open/x/about.md", tier: "group:design" }), null);
  const bare = workspaceNotes({ ...store, rowAccess: undefined }, APP, { scope: "private", rules: RULES, overrides: new PrivacyOverrides() });
  assert.equal(bare.beside("open/x/list.csv", { path: "open/x/about.md", tier: "private" }), null, "a row that can't be made private");
});

test("words are copied only from a file the writer may see, and never from a private one into the team's", () => {
  const owner = world().notes;
  assert.equal(owner.beside("open/x/list.csv", { path: "open/x/about.md" }).mayCopy("open/list.csv"), true);
  assert.equal(owner.beside("open/x/list.csv", { path: "open/x/about.md" }).mayCopy("shut/list.csv"), false);
  assert.equal(owner.beside("shut/x/list.csv", { path: "shut/x/about.md" }).mayCopy("shut/list.csv"), true);
  const member = world("team").notes;
  assert.equal(member.beside("shut/x/list.csv", { path: "shut/x/about.md", tier: "private" }).mayCopy("shut/list.csv"), false);
});

test("with nobody's access given it says so, and a missing object is not asked", () => {
  const notes = workspaceNotes({ actor: {} }, APP);
  assert.equal(notes.judges, false);
  assert.equal(notes.asks, false);
  assert.equal(notes.writes, false);
  assert.equal(Object.isFrozen(notes), true);
});

test("a log line that can't be written, or a host that refuses to wait, never stops the work", () => {
  const { store } = world();
  store.defer = () => { throw new Error("no"); };
  const notes = workspaceNotes(store, APP);
  assert.doesNotThrow(() => notes.later(Promise.resolve()));
  const loop = {};
  loop.loop = loop;
  assert.doesNotThrow(() => notes.said("example", loop));
});
