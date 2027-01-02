// The org chart's tables (`src/organization/object/orgTables.js`; Dev2, 2026-12-26: "lets have the table, but make sure that
// editing the note also edits the table atomically"). Over the real workspace object. Every check compares the tables
// with the chart worked out from the notes by an object that never kept any. Fake values only.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `orgSaved(sql)` dropped from `onPut` in `workspaceStore.js` → "a save writes the rows with the note" fails.
//  2. `ws_org_text_changed` left out of `TRIGGERS` → "a save writes the rows with the note" fails.
//  3. `ws_org_row_changed` left out → "every way a note can change" fails.
//  4. `last.version !== Number(version)` in `orgSeats` made always false → "a save rolled back" fails.
//  5. `orgRowsReplaced(sql)` dropped from `rows.js` → "a tree replaced whole" fails.
//  6. `sees(path)` dropped from `areas` or from `unread` in `areasFromTables` → "the areas one reader may see" fails.
//  7. `names AS position` made `position` in `areasFromTables` → "a position this reader can't see" fails.
//  8. The `ALTER TABLE` dropped from `prepareOrgTables` → "tables made before `names`" fails.
import assert from "node:assert/strict";
import test from "node:test";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { orgAreasAsk, orgChart, seatsFromNotes } from "../src/workspaceStore/orgChart.js";
import { orgChartFacts } from "../src/workspaceStore/orgChartFacts.js";
import { seatsFromTables } from "../src/organization/object/orgTables.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { noteProperties } from "../src/lists/properties.js";
import { positionsFromNotes } from "../src/organization/positionsFromNotes.js";
import { durableSqlite } from "./durableSqlite.mjs";

const position = (pos, actor, more = "") => `---\npos: ${pos}\nkind: bot\ntitle: T ${pos}\nactor: ${actor}\nreports_to: lead\n${more}---\n# Position\n`;
const NOTES = {
  "organization/positions/lead/about.md": "---\npos: pos-1\ntitle: Lead\nkind: human\nactor: acct-lead\nholder: \"@ada\"\norder: 2\n---\n# Lead\n",
  "organization/positions/cto/about.md": position("pos-3", "forge"),
  "areas/infra/about.md": "---\nposition: cto\nmetrics:\n  - Uptime, target 99\n  - Deploys\n---\n# Infra\n",
  "areas/infra/ci/about.md": "---\nposition: pos-3\nmetrics:\n  - Deploys\n---\n# CI\n",
  "areas/unheld/about.md": "---\nmetrics: Cost\n---\n# Unheld\n",
  "projects/one/about.md": "---\ntitle: One\n---\n# One\n",
};

async function world() {
  const { sql: plain, transact } = durableSqlite();
  let seen = null;
  const sql = { exec: (query, ...binds) => (seen?.push(query), plain.exec(query, ...binds)) };
  const state = {
    id: { toString: () => "ws_org" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise?.catch?.(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, { CONTEXT_ORG_CORE: "on", CONTEXT_POSITION_ACTOR_LINKS: "on" });
  const raw = object.ready();
  raw.rows.pinWorkspace("ws_org");
  raw.rows.setHome("object");
  raw.rows.setEncryption("none");
  raw.rows.markBackfilled(1);
  /** Rows changed, and the object told in the same step, as each of its own ops does (`serve.js`). */
  const put = (rows) => (raw.rows.put(rows), raw.onTreeChange({ paths: rows.map((row) => row.path) }));
  const ids = new Map();
  let at = 1;
  const rowFor = (path, noteId, etag) => ({ id: `row-${noteId}`, path, noteId, storageKey: `notes/${noteId}.md`, etag, uploaded: 1, size: 1, kind: "file", at: ++at });
  const folder = (path) => ({ id: `folder-${path}`, path, kind: "folder", at: ++at });
  async function save(path, body) {
    if (!ids.has(path)) ids.set(path, `0199a000-0000-7000-8000-${String(ids.size + 1).padStart(12, "0")}`);
    const { etag } = await raw.objects.put(`notes/${ids.get(path)}.md`, body);
    put([rowFor(path, ids.get(path), etag)]);
  }
  put(["organization", "areas", "projects", "bots"].map(folder));
  for (const [path, body] of Object.entries(NOTES)) await save(path, body);
  const meter = object.meter.sql;
  /** The chart worked out from the notes alone, over the same database, by a reader that has kept nothing. */
  const fromNotes = () => {
    const fresh = { exec: (query, ...binds) => plain.exec(query, ...binds) };
    orgChartFacts(fresh, raw.objects, "on", "on");
    plain.exec("SAVEPOINT look");
    try {
      return structuredClone(seatsFromNotes(fresh));
    } finally {
      plain.exec("ROLLBACK TO look");
      plain.exec("RELEASE look");
    }
  };
  const stale = () => plain.exec("SELECT stale FROM ws_org_state").toArray()[0].stale;
  const statements = (run) => {
    seen = [];
    run();
    const ran = seen;
    seen = null;
    return ran;
  };
  return { object, raw, put, sql: meter, plain, transact, save, ids, rowFor, folder, fromNotes, stale, statements };
}

/** The tables hold what the notes say, before anybody reads them. */
function same(w, message) {
  assert.equal(w.stale(), 0, `${message}: written with the change`);
  const kept = seatsFromTables(w.plain);
  assert.deepEqual(kept, w.fromNotes(), message);
  assert.deepEqual(seatsFromNotes(w.sql), kept, message);
  return kept;
}

test("the tables hold the chart: positions, areas and each area's metrics", async () => {
  const w = await world();
  const [lead, cto] = same(w, "as first written");
  assert.deepEqual([lead.id, lead.handle, lead.order, lead.aliases], ["pos-1", "@ada", 2, ["lead"]]);
  assert.deepEqual([cto.actor, cto.parent, cto.areas, cto.metrics], ["forge", "pos-1", ["infra", "infra/ci"], ["Uptime, target 99", "Deploys"]]);
  assert.deepEqual(w.plain.exec("SELECT area, path, position FROM ws_org_areas ORDER BY n").toArray().map((row) => ({ ...row })), [
    { area: "infra", path: "areas/infra/about.md", position: "pos-3" },
    { area: "infra/ci", path: "areas/infra/ci/about.md", position: "pos-3" },
    { area: "unheld", path: "areas/unheld/about.md", position: null },
  ]);
  assert.equal(w.plain.exec("SELECT COUNT(*) AS n FROM ws_org_metrics").toArray()[0].n, 4);
});

test("a save writes the rows with the note, though the note's own row lags behind", async () => {
  const w = await world();
  // The bytes alone, in one synchronous step: nothing awaited between the write and the look.
  w.raw.objects.put(`notes/${w.ids.get("organization/positions/cto/about.md")}.md`, position("pos-3", "anvil"));
  assert.equal(w.plain.exec("SELECT actor FROM ws_org_positions WHERE id = 'pos-3'").toArray()[0].actor, "anvil");
  same(w, "after the save");
});

test("every way a note can change changes the rows with it", async () => {
  const w = await world();
  const cto = "organization/positions/cto/about.md";
  const id = w.ids.get(cto);
  const actors = () => Object.fromEntries(same(w, "").map((seat) => [seat.id, seat.actor]));

  await w.save("organization/positions/ops/about.md", position("pos-4", "quill"));
  assert.deepEqual(actors(), { "pos-1": "acct-lead", "pos-3": "forge", "pos-4": "quill" }, "a new position");
  await w.save("areas/infra/about.md", "---\nposition: ops\n---\n# Infra\n");
  assert.deepEqual(same(w, "an area moved").find((seat) => seat.id === "pos-4").areas, ["infra"]);

  w.put([{ ...w.rowFor("organization/positions/tech/about.md", id, "x"), id: `row-${id}` }]);
  assert.deepEqual(same(w, "a renamed position").find((seat) => seat.id === "pos-3").aliases, ["tech"]);
  w.put([{ ...w.rowFor("archive/tech/about.md", id, "x"), id: `row-${id}` }]);
  assert.equal(actors()["pos-3"], undefined, "a position moved out");
  w.put([{ ...w.rowFor(cto, id, "x"), id: `row-${id}` }]);
  assert.equal(actors()["pos-3"], "forge", "and back");
  w.raw.objects.delete(`notes/${id}.md`);
  assert.equal(actors()["pos-3"], undefined, "its text deleted");

  // A row changed by a statement no listener hears of: marked all the same, so the next read has it.
  w.plain.exec("UPDATE ws_rows SET gone = 1 WHERE path = 'organization/positions/ops/about.md'");
  assert.equal(w.stale(), 1);
  assert.equal(seatsFromNotes(w.sql).some((seat) => seat.id === "pos-4"), false);
  same(w, "a row changed underneath");
});

test("a bot's card that a position links to renames its holder", async () => {
  const w = await world();
  await w.save("bots/ada/forge/about.md", "---\nbot: Forge\nmail_name: forge\n---\n");
  await w.save("organization/positions/cto/about.md", position("pos-3", '"[[bots/ada/forge/about]]"'));
  assert.equal(same(w, "linked").find((seat) => seat.id === "pos-3").actor, "forge");
  await w.save("bots/ada/forge/about.md", "---\nbot: Forge\nmail_name: smith\n---\n");
  assert.equal(same(w, "renamed").find((seat) => seat.id === "pos-3").actor, "smith");
});

test("the areas folder is followed when it is renamed", async () => {
  const w = await world();
  const rows = w.plain.exec("SELECT id, path FROM ws_rows WHERE path >= 'areas/' AND path < 'areas0'").toArray();
  w.put([{ ...w.folder("teams"), id: "folder-areas", role: "areas" }]);
  for (const row of rows) w.put([{ ...w.rowFor(row.path.replace("areas/", "teams/"), row.id.slice(4), "x"), id: row.id }]);
  assert.deepEqual(same(w, "renamed").find((seat) => seat.id === "pos-3").areas, ["infra", "infra/ci"]);
  await w.save("teams/new/about.md", "---\nposition: cto\n---\n");
  assert.deepEqual(same(w, "a new area under it").find((seat) => seat.id === "pos-3").areas, ["infra", "infra/ci", "new"]);
});

test("a tree replaced whole is read again", async () => {
  const w = await world();
  same(w, "before");
  w.raw.rows.snapshot({ epoch: "e1", last: true, rows: [w.folder("projects")] });
  assert.deepEqual(seatsFromNotes(w.sql), []);
  same(w, "after");
});

test("a save rolled back leaves the rows as they were, and nobody is answered from it", async () => {
  const w = await world();
  const before = same(w, "before");
  assert.throws(() => w.transact(() => {
    w.raw.objects.put(`notes/${w.ids.get("organization/positions/cto/about.md")}.md`, position("pos-3", "anvil"));
    assert.equal(orgChart(w.sql).seats.find((seat) => seat.id === "pos-3").actor, "anvil");
    throw new Error("the save failed");
  }), /the save failed/);
  assert.deepEqual(same(w, "after"), before);
});

test("a save elsewhere costs the chart nothing, and reading it unchanged is its own row and its app's switch", async () => {
  const w = await world();
  same(w, "before");
  const version = () => w.plain.exec("SELECT version FROM ws_org_state").toArray()[0].version;
  const was = version();
  await w.save("projects/one/about.md", "---\ntitle: Two\n---\n# Two\n");
  await w.save("areas/infra/notes.md", "# Notes\n");
  assert.equal(version(), was, "no rows were written again");
  const ran = w.statements(() => seatsFromNotes(w.sql));
  assert.deepEqual(ran, ["SELECT is_off, at FROM ws_app_switches WHERE app = ?", "SELECT stale, version FROM ws_org_state WHERE id = 1"]);
});

test("the areas one reader may see, from the rows, and the pages the rows can't answer for", async () => {
  const w = await world();
  const ask = (sees) => orgAreasAsk(w.sql, sees);
  assert.deepEqual(ask(() => true), {
    served: true,
    areasRoot: "areas",
    areas: [
      { area: "infra", path: "areas/infra/about.md", position: "cto", metrics: ["Uptime, target 99", "Deploys"] },
      { area: "infra/ci", path: "areas/infra/ci/about.md", position: "pos-3", metrics: ["Deploys"] },
      { area: "unheld", path: "areas/unheld/about.md", position: null, metrics: ["Cost"] },
    ],
    unread: [],
  });
  // One too long to keep the front matter of is the reader's to open.
  await w.save("areas/long/about.md", `---\nposition: cto\nnotes: ${"x".repeat(40_000)}\n---\n`);
  assert.deepEqual(ask(() => true).unread, ["areas/long/about.md"]);
  assert.deepEqual(ask(() => true).areas.map(({ area }) => area), ["infra", "infra/ci", "unheld"]);
  // Judged now, for whoever asks: nothing of a page they can't open, its name included.
  const hidden = new Set(["areas/infra/about.md", "areas/long/about.md"]);
  const seen = ask((path) => !hidden.has(path));
  assert.deepEqual([seen.areas.map(({ area }) => area), seen.unread], [["infra/ci", "unheld"], []]);
  assert.ok(!JSON.stringify(seen).includes("Uptime"));
  // A save shows on the next ask.
  await w.save("areas/unheld/about.md", "---\nposition: lead\nmetrics: Spend\n---\n");
  assert.deepEqual(ask(() => true).areas.find(({ area }) => area === "unheld"), { area: "unheld", path: "areas/unheld/about.md", position: "lead", metrics: ["Spend"] });
});

test("asked through the object's door, each reader is judged by the rules there", async () => {
  const w = await world();
  const client = workspaceClient({ WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: (request) => w.object.fetch(request) }) } }, "ws_org");
  const ask = (scope) => client.facts({ ask: "orgAreas", scope, groups: [], audience: "member" });
  assert.equal((await ask("team")).served, false, "no rules to judge by");
  w.raw.rows.putRules({ etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }], notes: [{ path: "areas/infra/about.md", visibility: "private" }] }, "member");
  assert.deepEqual((await ask("team")).areas.map(({ area }) => area), ["infra/ci", "unheld"]);
  assert.deepEqual((await ask("private")).areas.map(({ area }) => area), ["infra", "infra/ci", "unheld"]);
});

test("a position this reader can't see never changes whose an area is on their chart", async () => {
  const w = await world();
  // Both can be called `cto`: `pos-3` by its note's name, and a hidden one by its own `id:`.
  await w.save("organization/positions/shadow/about.md", "---\npos: pos-9\nid: cto\nkind: bot\nactor: ghost\n---\n");
  const hidden = "organization/positions/shadow/about.md";
  const paths = Object.keys(NOTES).filter((path) => path.startsWith("organization/"));
  const seats = paths.map((path) => ({ path, properties: noteProperties(NOTES[path]) }));
  const areasOf = (areas) => positionsFromNotes(seats, areas, true).positions.map(({ id, areas: held, metrics }) => [id, held, metrics]);
  const read = Object.keys(NOTES).filter((path) => path.startsWith("areas/")).map((path) => ({ area: path.slice(6, -9), ...noteProperties(NOTES[path]) })).sort((a, b) => (a.area < b.area ? -1 : 1));
  const { areas } = orgAreasAsk(w.sql, (path) => path !== hidden);
  assert.deepEqual(areasOf(areas), areasOf(read));
  assert.deepEqual(areasOf(areas).find(([id]) => id === "pos-3")[1], ["infra", "infra/ci"]);
  assert.ok(!JSON.stringify(areas).includes("pos-9"));
});

test("tables made before `names` get it, and their areas read whole", async () => {
  const w = await world();
  w.plain.exec("ALTER TABLE ws_org_areas DROP COLUMN names");
  const fresh = { exec: (query, ...binds) => w.plain.exec(query, ...binds) };
  orgChartFacts(fresh, w.raw.objects, "on", "on");
  assert.deepEqual(orgAreasAsk(fresh, () => true).areas.map(({ area, position }) => [area, position]), [["infra", "cto"], ["infra/ci", "pos-3"], ["unheld", null]]);
});

// SUPA-476: the positions, areas and area metrics tables checked against the notes (`src/organization/object/orgRowsCheck.js`).
// Sabotage, confirmed (applied, run, named case failing, reverted): `Object.is(norm(...))` made always true in
// `compareOrgRows` → "a changed column is counted" fails; `due.set` dropped → "one check per interval" fails.
test("the tables are compared with the notes: a changed, a missing and a metric row are counted by column, never named", async () => {
  const { checkOrgRows } = await import("../src/workspaceStore/orgChart.js");
  const { orgParityOf } = await import("../src/organization/object/orgRowsCheck.js");
  const { ORG_CHECK_EVERY_MS } = await import("../src/organization/object/orgRowsCheck.js");
  const w = await world();
  same(w, "before the check");
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line));
  try {
    checkOrgRows(w.sql, 1_000);
    assert.deepEqual(orgParityOf(w.plain), { same: 1, differ: 0 }, "the tables match the notes");
    checkOrgRows(w.sql, 1_001);
    assert.deepEqual(orgParityOf(w.plain), { same: 1, differ: 0 }, "not again inside the interval");

    w.plain.exec("UPDATE ws_org_positions SET actor = 'mallory' WHERE id = 'pos-3'");
    w.plain.exec("UPDATE ws_org_metrics SET metric = 'Secret' WHERE metric = 'Deploys' AND n = 1");
    w.plain.exec("DELETE FROM ws_org_areas WHERE area = 'unheld'");
    checkOrgRows(w.sql, 1_000 + ORG_CHECK_EVERY_MS);
  } finally {
    console.log = log;
  }
  assert.deepEqual(orgParityOf(w.plain), { same: 1, differ: 1 }, "one check, one difference");
  const logged = JSON.parse(lines.filter((line) => line.includes("org_table_check")).at(-1));
  assert.equal(logged.event, "org_table_check");
  assert.equal(logged.differ, 4, "four rows differ: a position, a metric, and an area and its metrics that are gone");
  assert.deepEqual(logged.columns, { "positions.actor": 1, "metrics.metric": 1, "areas.row": 1, "metrics.row": 1 });
  for (const text of ["mallory", "forge", "Secret", "unheld", "pos-3", "organization/", "areas/"]) {
    assert.ok(!lines.some((line) => line.includes(text)), `the log names nothing of a note: ${text}`);
  }
});

test("a check is skipped while the tables are behind the notes, and never throws into a read", async () => {
  const { checkOrgRows } = await import("../src/workspaceStore/orgChart.js");
  const { orgParityOf } = await import("../src/organization/object/orgRowsCheck.js");
  const w = await world();
  same(w, "built");
  w.plain.exec("UPDATE ws_org_state SET stale = 1 WHERE id = 1");
  checkOrgRows(w.sql, 5_000_000);
  assert.deepEqual(orgParityOf(w.plain), { same: 0, differ: 0 }, "behind: nothing counted");
  w.plain.exec("UPDATE ws_org_state SET stale = 0 WHERE id = 1");
  w.plain.exec("DROP TABLE ws_org_metrics");
  const logs = [];
  const log = console.log;
  console.log = (line) => logs.push(String(line));
  try {
    checkOrgRows(w.sql, 9_000_000);
  } finally {
    console.log = log;
  }
  assert.deepEqual(orgParityOf(w.plain), { same: 0, differ: 0 }, "a failed check counts nothing");
  assert.ok(logs.some((line) => line.includes("org_table_check_failed")));
});
