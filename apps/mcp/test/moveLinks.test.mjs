// What a move's link rewrite looks up in the workspace object (src/workspaceStore/moveLinks.js; SUPA-476), compared
// with the old way: every note listed, and `candidates` over every note's facts.
//
// Sabotage, each confirmed to fail a case here: drop the unread notes (a note given its row after its text was read
// links to nothing); fold a name without its hyphens, or look up the plain letters of a name that has others; set
// aside fewer spaces than `\s`, or drop either letter of `SMALL`; let a gone row answer; drop `ws_rows_elsewhere`; ask for the folders in `area:` alone.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient, HOMES } from "../src/workspaceStore/api.js";
import { foldedName } from "../src/workspaceStore/moveLinks.js";
import { movedAreaFolders } from "../src/moves/areaLines.js";
import { looseName } from "../../../packages/shared/src/links.ts";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function world() {
  const db = new DatabaseSync(":memory:");
  const asked = [];
  const sql = {
    exec(query, ...binds) {
      asked.push(query);
      const statement = db.prepare(query);
      const rows = /^\s*SELECT/i.test(query) ? statement.all(...binds) : (statement.run(...binds), []);
      return { toArray: () => rows };
    },
  };
  let facts = null;
  const kept = texObjects(sql, {
    onPut: (key, change) => change.changed && facts?.projectIndexNoted(key),
    onDelete: (key) => facts?.projectIndexNoted(key),
  });
  const rows = workspaceRows(sql);
  facts = workspaceFacts(sql, kept);
  const store = { objects: kept, rows, members: workspaceMembers(sql), facts };
  const env = { WORKSPACE_STORE: { idFromName: (name) => ({ name }), get: () => ({ fetch: (request) => serveWorkspaceStore(store, request) }) } };
  return { sql, asked, facts, ws: workspaceClient(env, "ws_one") };
}

const ID = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const RULES = { etag: "m.1", accessVersion: 1, folders: [], notes: [] };
const row = (n, path, over = {}) => ({ id: `row${n}`, noteId: ID(n), path, kind: "file", storageKey: `notes/${ID(n)}.md`, etag: "e", size: 1, collaborates: false, uploaded: 1, at: 1, ...over });

const NOTES = {
  1: ["projects/launch/about.md", "---\narea: areas/growth\n---\nSee [[Love Thy Neighbor]] and [b](./brief.md).\n"],
  2: ["projects/launch/brief.md", "[[about]]\n"],
  3: ["areas/growth/about.md", "# Growth\n"],
  4: ["bots/ann/about.md", "---\nworks_in:\n  - \"areas/growth · 20%\"\n---\n"],
  5: ["notes/love-thy-neighbor.md", "[p](projects/launch/about.md)\n"],
  6: ["notes/other.md", "area: areas/growth\n"],
  7: ["people/love_thy neighbor.md", "hello\n"],
  8: ["notes/élan.md", "plain\n"],
};

async function filled(over = {}) {
  const w = world();
  const texts = { ...NOTES, ...over };
  for (const [n, [, text]] of Object.entries(texts)) await w.ws.bodies.put(`notes/${ID(n)}.md`, text);
  await w.ws.rows.put(Object.entries(texts).map(([n, [path]]) => row(n, path)));
  await w.ws.rules.put(RULES);
  await w.ws.setHome(HOMES.OBJECT);
  return w;
}

const ask = (w, over) => w.facts.rows({ ask: "moveLinks", sources: [], names: [], shared: [], folders: [], ...over }).links;
const sorted = (list) => [...list].sort();

test("the notes a move's rewrite needs are looked up: links by path and name, names alike, and area lines", { skip }, async () => {
  const w = await filled();
  const found = ask(w, { sources: ["projects/launch/about.md"], names: ["about"], shared: ["about", "Love Thy Neighbor"], folders: ["areas/growth"] });
  assert.deepEqual(sorted(found.pointing), ["notes/love-thy-neighbor.md", "projects/launch/brief.md"]);
  assert.deepEqual(sorted(found.shared), ["areas/growth/about.md", "bots/ann/about.md", "notes/love-thy-neighbor.md", "people/love_thy neighbor.md", "projects/launch/about.md"]);
  assert.deepEqual(sorted(found.areas), ["bots/ann/about.md", "projects/launch/about.md"]);
  assert.deepEqual(found.unparsed, []);
  // The door answers it, and the same notes point as every note's facts say.
  const door = await w.ws.factRows({ ask: "moveLinks", sources: ["projects/launch/about.md"], names: ["about"], shared: [], folders: [] });
  assert.equal(door.served, true);
  assert.deepEqual(sorted(door.links.pointing), sorted(w.facts.rows({ ask: "candidates", sources: ["projects/launch/about.md"], names: ["about"] }).candidates.pointing));
});

test("a saved, moved or trashed note is answered as it is now", { skip }, async () => {
  const w = await filled();
  const plan = { sources: ["projects/launch/about.md"], shared: ["about"] };
  ask(w, plan);
  await w.ws.bodies.put(`notes/${ID(6)}.md`, "[p](projects/launch/about.md)\n");
  await w.ws.rows.put([row(5, "archive/neighbor.md", { at: 2 })]);
  await w.ws.rows.remove(["row3"], 2);
  const found = ask(w, plan);
  assert.deepEqual(sorted(found.pointing), ["archive/neighbor.md", "notes/other.md"]);
  assert.deepEqual(sorted(found.shared), ["bots/ann/about.md", "projects/launch/about.md"]);
});

test("a note whose text was read before a row named it is read once one does", { skip }, async () => {
  const w = await filled();
  await w.ws.bodies.put(`notes/${ID(9)}.md`, "[p](projects/launch/about.md)\n");
  const plan = { sources: ["projects/launch/about.md"] };
  assert.deepEqual(ask(w, plan).pointing, ["notes/love-thy-neighbor.md"]);
  await w.ws.rows.put([row(9, "notes/late.md")]);
  assert.deepEqual(sorted(ask(w, plan).pointing), ["notes/late.md", "notes/love-thy-neighbor.md"]);
  // The same for a workspace whose index was built before these were kept.
  await w.ws.bodies.put(`notes/${ID(10)}.md`, "[p](projects/launch/about.md)\n");
  ask(w, plan);
  w.sql.exec("DROP TABLE ws_facts_unread");
  await w.ws.rows.put([row(10, "notes/later.md")]);
  const again = workspaceFacts(w.sql, texObjects(w.sql));
  assert.ok(again.rows({ ask: "moveLinks", names: [], shared: [], folders: [], ...plan }).links.pointing.includes("notes/later.md"));
});

test("it says it cannot be sure rather than answer short", { skip }, async () => {
  const w = await filled();
  assert.equal(ask(w, { shared: ["Élan"] }), null, "a name SQLite cannot fold");
  assert.deepEqual(ask(w, { shared: ["cafe — plan"] }).shared, [], "a dash has one case, so it can be looked up");
  await w.ws.rows.put([row(11, "notes/elsewhere.md", { storageKey: "old/elsewhere.md" })]);
  assert.deepEqual(ask(w, {}).unparsed, ["notes/elsewhere.md"], "a note whose text is somewhere else may hold any link");
  assert.equal(ask(w, { sources: Array.from({ length: 2_001 }, (_, n) => `a/${n}.md`) }), null, "more than one ask holds");
});

test("no name a bare link reads as another is folded apart from it", { skip }, async () => {
  const w = await filled();
  const names = ["Love Thy  Neighbor", "love_thy-neighbor", "LOVE-THY-NEIGHBOR", " love thy neighbor"];
  for (const name of names) {
    assert.equal(looseName(name), "love-thy-neighbor");
    assert.equal(foldedName(name), foldedName("love-thy-neighbor"));
    assert.deepEqual(sorted(ask(w, { shared: [name] }).shared), ["notes/love-thy-neighbor.md", "people/love_thy neighbor.md"]);
  }
});

/** Every character, in chunks: one JavaScript reads as a space, or makes small, must fold in SQLite as it does there. */
test("every space and every capital JavaScript knows folds the same way in a row's name", { skip }, async () => {
  const w = await filled();
  const characters = [];
  for (let code = 1; code <= 0x10ffff; code += 1) {
    if (code >= 0xd800 && code <= 0xdfff) continue;
    const character = String.fromCodePoint(code);
    if (/\s/.test(character) || character.toLowerCase() !== character) characters.push(character);
  }
  const askable = characters.filter((character) => foldedName(looseName(`a${character}b`)) !== null);
  assert.ok(askable.length > 50 && askable.length < 200 && askable.includes("\u212a") && askable.includes("\u0130") && askable.includes("\u3000"));
  for (const [at, character] of askable.entries()) {
    const path = `folds/${at}/a${character}b.md`;
    await w.ws.rows.put([row(1000 + at, path)]);
    assert.ok(ask(w, { shared: [looseName(`a${character}b`)] }).shared.includes(path), `U+${character.codePointAt(0).toString(16)}`);
  }
});

test("only a folder whose front note moved and kept its name is asked about", () => {
  const moved = (...pairs) => movedAreaFolders(new Map(pairs));
  assert.deepEqual(moved(["areas/a/about.md", "areas/b/about.md"], ["areas/a/x.md", "areas/b/x.md"]), ["areas/a"]);
  assert.deepEqual(moved(["areas/a/about.md", "areas/b.md"], ["about.md", "areas/c/about.md"]), []);
});
