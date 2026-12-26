// The bots' cards as a table (`src/workspaceStore/botCards.js`, SUPA-476). Over the real workspace object. Every check
// compares it with the cards read from the notes each time, as they were before. Fake values only.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `botCardsSaved(sql)` dropped from `orgSaved` → "a save writes the cards" fails.
//  2. `ws_bot_card_text_changed` left out of `TRIGGERS` → "a save writes the cards" fails.
//  3. `ws_bot_card_row_changed` left out → "every way a card can change" fails.
//  4. `last.version !== Number(version)` made always false → "a save rolled back" fails.
//  5. `botCardRowsReplaced(sql)` dropped from `rows.js` → "a tree replaced whole" fails.
//  6. `areas === root` dropped → "the Areas folder renamed, and another" fails.
import assert from "node:assert/strict";
import test from "node:test";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { botDirectory } from "../src/workspaceStore/botDirectory.js";
import { durableSqlite } from "./durableSqlite.mjs";

const card = (name, more = "") => `---\nholder: ${name}\nkind: agent\nbot: ${name.toLowerCase()}\nmail_name: ${name.toLowerCase()}\n${more}---\n# ${name}\n`;
const NOTES = {
  "bots/ada/forge/about.md": card("Forge", "works_in:\n  - areas/infra · 20%\n"),
  "bots/flat/about.md": card("Flat"),
  "bots/flat/inner/about.md": card("Inner"),
  "bots/ada/forge/mail/one.md": card("Mail"),
  "areas/bots/older/about.md": card("Older"),
  "areas/people/ada.md": "---\nkind: person\ndelegate: forge\n---\n# Ada\n",
  "areas/people/oldest.md": card("Oldest"),
  "areas/people/deep/not.md": card("Not"),
  "areas/infra/about.md": card("Area"),
  "projects/one/about.md": card("Project"),
};

async function world() {
  const { sql: plain, transact } = durableSqlite();
  const state = {
    id: { toString: () => "ws_cards" },
    storage: { sql: plain, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise?.catch?.(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, { CONTEXT_ORG_CORE: "on" });
  const store = object.ready();
  // The handle the object itself reads through: its cards are kept by it.
  const { sql } = object.meter;
  store.rows.pinWorkspace("ws_cards");
  store.rows.setHome("object");
  store.rows.setEncryption("none");
  store.rows.markBackfilled(1);
  const ids = new Map();
  let at = 1;
  const put = (rows) => (store.rows.put(rows), store.onTreeChange({ paths: rows.map((row) => row.path) }));
  const rowFor = (path, noteId, etag = "e") => ({ id: `row-${noteId}`, path, noteId, storageKey: `notes/${noteId}.md`, etag, uploaded: 1, size: 1, kind: "file", at: ++at });
  const folder = (path, more = {}) => ({ id: `folder-${path}`, path, kind: "folder", at: ++at, ...more });
  const text = async (path, body) => {
    if (!ids.has(path)) ids.set(path, `0199a000-0000-7000-8000-${String(ids.size + 1).padStart(12, "0")}`);
    return (await store.objects.put(`notes/${ids.get(path)}.md`, body)).etag;
  };
  const save = async (path, body) => put([rowFor(path, ids.get(path) ?? (await text(path, body), ids.get(path)), await text(path, body))]);
  put(["areas", "bots", "projects"].map((path) => folder(path)));
  for (const [path, body] of Object.entries(NOTES)) await save(path, body);
  const areasRoot = () => store.facts.jobs({}, null, () => true)?.jobs?.areas ?? null;
  const directory = (handle) => botDirectory({ sql: handle, rows: store.rows, facts: store.facts, areasRoot }).cards();
  const stale = () => plain.exec("SELECT stale FROM ws_bot_card_state").toArray()[0].stale;
  /** The table is written with the change, and says what the notes say. */
  const same = (message) => {
    assert.equal(stale(), 0, `${message}: written with the change`);
    const kept = directory(sql);
    assert.deepEqual(kept, directory(null), message);
    return kept.map((each) => each.path);
  };
  return { store, sql, plain, transact, ids, put, rowFor, folder, text, save, same, directory };
}
const FIRST = ["bots/ada/forge/about.md", "bots/flat/about.md", "areas/bots/older/about.md", "areas/people/oldest.md"];

test("a save writes the cards with the note, and only the cards", async () => {
  const w = await world();
  assert.deepEqual(w.same("as made"), FIRST);
  // And the one inside a bot's own folder, which the directory sets aside.
  assert.deepEqual(w.plain.exec("SELECT path FROM ws_bot_cards ORDER BY n").toArray().map((row) => row.path).filter((path) => !FIRST.includes(path)), ["bots/flat/inner/about.md"]);
  await w.text("bots/ada/forge/about.md", card("Forge", "reach: webhook\n"));
  await w.save("bots/ada/forge/about.md", card("Forge", "reach: webhook\n"));
  w.same("an edit");
  assert.equal(w.directory(w.sql)[0].props.reach, "webhook");
  await w.save("areas/people/ada.md", card("Ada"));
  assert.ok(w.same("a person's note made a bot's").includes("areas/people/ada.md"));
  await w.save("bots/flat/about.md", "# No card now\n");
  assert.ok(!w.same("a card's front matter taken out").includes("bots/flat/about.md"));
});

test("every way a card can change: made, moved, archived, brought back, its text gone", async () => {
  const w = await world();
  await w.save("bots/ada/anvil/about.md", card("Anvil"));
  assert.ok(w.same("made").includes("bots/ada/anvil/about.md"));
  const id = w.ids.get("bots/ada/anvil/about.md");
  w.put([w.rowFor("archive/bots/anvil/about.md", id)]);
  assert.deepEqual(w.same("archived"), FIRST);
  w.put([w.rowFor("bots/kim/anvil/about.md", id)]);
  assert.ok(w.same("brought back under somebody else").includes("bots/kim/anvil/about.md"));
  w.store.objects.delete(`notes/${id}.md`);
  assert.deepEqual(w.same("its text deleted"), FIRST);
  // A row changed by a statement no listener hears of: marked all the same, so the next read has it.
  w.plain.exec("UPDATE ws_rows SET gone = 1 WHERE path = 'bots/flat/about.md'");
  assert.deepEqual(w.directory(w.sql), w.directory(null));
  assert.ok(!w.same("a row changed underneath").includes("bots/flat/about.md"));
});

test("a change of anything else leaves the table alone", async () => {
  const w = await world();
  const version = () => w.plain.exec("SELECT version FROM ws_bot_card_state").toArray()[0].version;
  const before = version();
  await w.save("bots/ada/forge/mail/two.md", card("Mail"));
  await w.save("projects/one/about.md", card("Project", "status: done\n"));
  await w.save("areas/infra/about.md", "# Infra\n");
  w.directory(w.sql);
  assert.equal(version(), before);
});

test("the Areas folder renamed, and another folder given its job", async () => {
  const w = await world();
  // Its notes move with it.
  w.put([w.folder("areas", { path: "Teams", role: "areas" })]);
  assert.ok(w.same("renamed").includes("Teams/people/oldest.md"));
  await w.save("Teams/people/new.md", card("New"));
  assert.ok(w.same("a card in the renamed folder").includes("Teams/people/new.md"));
  // No note moves here: only which folder is the Areas folder.
  w.put([w.folder("squads")]);
  await w.save("squads/people/kit.md", card("Kit"));
  w.put([w.folder("areas", { path: "Teams", role: null }), w.folder("squads", { role: "areas" })]);
  const kept = w.directory(w.sql);
  assert.deepEqual(kept, w.directory(null));
  assert.deepEqual(kept.map((each) => each.path).filter((path) => !path.startsWith("bots/")), ["squads/people/kit.md"]);
});

test("a save rolled back takes its cards with it", async () => {
  const w = await world();
  await w.text("bots/ada/anvil/about.md", card("Anvil"));
  w.plain.exec("SAVEPOINT save");
  w.put([w.rowFor("bots/ada/anvil/about.md", w.ids.get("bots/ada/anvil/about.md"))]);
  assert.equal(w.same("made").length, 5);
  w.plain.exec("ROLLBACK TO save");
  w.plain.exec("RELEASE save");
  assert.deepEqual(w.same("rolled back"), FIRST);
});

test("a tree replaced whole is read again", async () => {
  const w = await world();
  w.store.rows.snapshot({ epoch: "e1", last: true, rows: [w.folder("areas"), w.folder("bots")] });
  assert.deepEqual(w.directory(w.sql), []);
});
