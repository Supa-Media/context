// A check-in's projects come from the projects table (`packages/projects/object/projectStalls.js` `fromTable`, SUPA-474), and
// are the same as the ones worked out from the notes. Over the real workspace object; fake values only.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `nextOf` left out of `owned`'s table branch → "opens no project note" fails.
//  2. `isOwnedProjectAbout` left out of `fromTable` → "the same projects" fails (a sub-project is listed).
//  3. `more: propsAt` left as the table's → "the same projects" fails (a blocked one loses what it waits for).
//  4. `sees` not passed to `projectRows` → "only what the reader may open" fails (a step of a sheet they may not see).
//  5. `fromTable` answering `[]` for null → "a table that can't answer" fails.
//  6. `isProjectAbout` left out of `scan` → "the same stall alerts" fails (one in the backlog is alerted).
//  7. `lastUpdate` made `() => 0` in `scan` → the same case fails (a step before the last update is late).
//  8. `mine` not passed on in `fromTable` → "only a bot's own projects are read whole" fails (every row is read).
//  9. `looked` left out of `roomFor` → the same case fails (another bot's projects take no room).
// 10. `looked.set(path, readProps(path))` left out of it → the same case fails (one whose row is behind its note).
import assert from "node:assert/strict";
import test from "node:test";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { projectsOnHere } from "./helpers/projectsOn.mjs";
import { durableSqlite } from "./durableSqlite.mjs";

const NOW = Date.UTC(2026, 11, 26, 15);
const note = (front, steps = "") => `---\n${front}\n---\n${steps === "" ? "" : `\n## Timeline\n\`\`\`csv\nstep,owner,due\n${steps}\n\`\`\`\n`}\n# Heading\n`;
const PROJECTS = {
  "projects/dated/about.md": note("status: in progress\npriority: P1\ndue: 2027-01-05\nowner: forge\nassignee: anvil\nask: Build it", "code,anvil,2026-12-28 9:00 AM ET"),
  "projects/list-of-names/about.md": note("status: in progress\nowner: [forge, anvil]\nbuilder: \"[[bots/ada/forge/about]]\"\npriority: 2"),
  "projects/acting/about.md": note("status: in progress\nbuilder: forge\ndue: 2026-12-27"),
  "projects/nobodys/about.md": note("status: backlog\nowner: \"@ada\"\narea: areas/shop"),
  "projects/later/about.md": note("status: backlog\nassignee: forge\nlook_again: 2027-02-01"),
  "projects/stuck/about.md": note("status: blocked\nowner: \"@ada\"\nassignee: forge\ndone_when: The shop answers\ndue: 2026-12-30"),
  "projects/said-updated/about.md": note("status: in progress\nassignee: forge\nupdated: 2026-12-27", "first,forge,2026-12-26 9:00 PM ET\nsecond,forge,2026-12-29 9:00 AM ET"),
  "projects/over/about.md": note("status: finished\nassignee: forge"),
  "projects/off/about.md": note("status: paused\nassignee: forge"),
  "projects/backlog/tucked/about.md": note("status: in progress\nassignee: forge"),
  "projects/dated/part/about.md": note("status: in progress\nassignee: forge"),
  "projects/no-front/about.md": "# Only words\n",
};

async function world() {
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => "ws_table" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise?.catch?.(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const store = new WorkspaceStore(state, { CONTEXT_ORG_CORE: "on", CONTEXT_POSITION_NUMBERS: "on", CONTEXT_PROJECT_INDEX: "serve" }).ready();
  store.rows.pinWorkspace("ws_table");
  projectsOnHere(store.sql);
  store.rows.setHome("object");
  store.rows.setEncryption("none");
  store.rows.markBackfilled(1);
  const opened = [];
  const ids = new Map();
  const folders = new Set();
  const save = async (path, body) => {
    path.split("/").slice(0, -1).forEach((_, index, parts) => {
      const folder = parts.slice(0, index + 1).join("/");
      if (!folders.has(folder)) store.rows.put([{ id: `folder-${folders.add(folder).size}`, path: folder, kind: "folder", at: 1 }]);
    });
    if (!ids.has(path)) ids.set(path, `0199a000-0000-7000-8000-${String(ids.size + 1).padStart(12, "0")}`);
    const noteId = ids.get(path);
    const { etag } = await store.objects.put(`notes/${noteId}.md`, body);
    store.rows.put([{ id: `row-${noteId}`, path, noteId, storageKey: `notes/${noteId}.md`, etag, uploaded: 1, size: body.length, kind: "file", at: NOW - 3_600_000 }]);
  };
  await save("areas/about.md", "---\nrole: areas\n---\n# Areas");
  await save("areas/shop/about.md", "---\nposition: pos-3\n---\n# Shop");
  await save("areas/people/ada.md", '---\nkind: person\nhandle: "@ada"\ndelegate: anvil\n---\n# Ada');
  await save("organization/positions/lead/about.md", "---\nkind: human\nactor: acct-ada\npos: pos-1\ntitle: Lead\n---\n# Lead");
  for (const [index, bot] of ["forge", "anvil"].entries()) {
    await save(`organization/positions/seat-${bot}/about.md`, `---\nkind: bot\nactor: ${bot}\npos: pos-${index + 2}\nreports_to: pos-1\ntitle: Seat ${bot}\n---\n# Seat`);
    await save(`bots/ada/${bot}/about.md`, `---\nholder: ${bot}\nkind: agent\nbot: ${bot}\nmail_name: ${bot}\nbelongs_to: "@ada"\n---\n# ${bot}`);
  }
  for (const [path, body] of Object.entries(PROJECTS)) await save(path, body);
  const everyone = () => true;
  for (let turn = 0; turn < 20 && store.facts.projectRows({}, everyone) === null; turn += 1);
  const { projectRows } = store.facts;
  assert.notEqual(projectRows({}, everyone), null, "the table is filled");
  /** `work` with the notes read as they were before the table. */
  const fromNotes = (work) => {
    store.facts.projectRows = () => null;
    try {
      return work();
    } finally {
      store.facts.projectRows = projectRows;
    }
  };
  const { get } = store.objects;
  store.objects.get = (key, ...more) => (opened.push(key), get.call(store.objects, key, ...more));
  const openedBy = (work) => {
    opened.length = 0;
    work();
    const projects = new Set([...ids].filter(([path]) => path.startsWith("projects/")).map(([, id]) => `notes/${id}.md`));
    return opened.filter((key) => projects.has(key)).length;
  };
  return { store, stalls: store.apps.of("projects").app.projectStalls, save, fromNotes, openedBy, ids };
}
const everyone = () => true;

test("the same projects for every bot, and the same ones held", async () => {
  const w = await world();
  for (const bot of ["forge", "anvil", "nobody"]) {
    const table = w.stalls.owned(bot, everyone, NOW);
    assert.deepEqual(table, w.fromNotes(() => w.stalls.owned(bot, everyone, NOW)), bot);
    if (bot === "forge") {
      const by = new Map(table.map((each) => [each.path, each]));
      assert.equal(by.has("projects/dated/part/about.md"), false, "a sub-project is not listed");
      assert.equal(by.has("projects/over/about.md"), false, "a finished one is not listed");
      assert.equal(by.get("projects/dated/about.md").step, "code");
      assert.equal(by.get("projects/said-updated/about.md").step, "second", "a step before its last update is behind it");
      assert.equal(by.get("projects/stuck/about.md").blocker.doneWhen, "The shop answers");
      assert.equal(by.get("projects/later/about.md").later, true);
    }
  }
  const held = w.stalls.held(NOW);
  assert.ok(held.length >= 6 && held.some((each) => each.triage), JSON.stringify(held));
  assert.deepEqual(held, w.fromNotes(() => w.stalls.held(NOW)));
});

test("only a bot's own projects are read whole, and room still counts every project", async () => {
  const w = await world();
  await w.save("bots/ada/forge/about.md", '---\nholder: forge\nkind: agent\nbot: claude-code\nmail_name: forge\nbelongs_to: "@ada"\nruns_on: cloudflare\n---\n# forge');
  // A bot holds 4 at most, so some of forge's are finished first and it has room.
  for (const name of ["backlog/tucked", "said-updated", "stuck", "list-of-names"]) await w.save(`projects/${name}/about.md`, note("status: done\nassignee: forge"));
  const { projectRows } = w.store.facts;
  let read = null;
  w.store.facts.projectRows = function (...asked) {
    const rows = projectRows.apply(this, asked);
    // The first is the check-in's own; a comparison of the table with the notes may read it again after.
    read ??= rows.map((row) => row.path);
    return rows;
  };
  const table = w.stalls.owned("anvil", everyone, NOW);
  assert.deepEqual(read, table.map((each) => each.path).sort(), "nobody else's row is read");
  assert.ok(read.length > 0 && read.length < 5, String(read));
  const { room } = table.find((each) => each.unassigned);
  assert.ok(room.length > 0);
  assert.deepEqual(room, w.fromNotes(() => w.stalls.owned("anvil", everyone, NOW)).find((each) => each.unassigned).room);
  // More held by the other bot, which this one's rows do not say, takes its room.
  const roomOf = (rows) => rows.find((each) => each.unassigned).room.find((each) => each.bot === "forge")?.room ?? 0;
  const had = roomOf(table);
  await w.save("projects/off/about.md", note("status: in progress\nassignee: forge"));
  assert.equal(roomOf(w.stalls.owned("anvil", everyone, NOW)), had - 1);
  // A row behind its note is read before it is judged, and counts all the same.
  w.store.sql.exec("UPDATE ws_project_index SET filled = NULL WHERE key = ?", `notes/${w.ids.get("projects/acting/about.md")}.md`);
  assert.equal(roomOf(w.stalls.owned("anvil", everyone, NOW)), had - 1);
});

test("a save is in the next answer", async () => {
  const w = await world();
  await w.save("projects/acting/about.md", note("status: in progress\nassignee: anvil\nask: Look at it"));
  assert.equal(w.stalls.owned("forge", everyone, NOW).some((each) => each.path === "projects/acting/about.md"), false);
  assert.equal(w.stalls.owned("anvil", everyone, NOW).find((each) => each.path === "projects/acting/about.md").ask, "Look at it");
});

test("only what the reader may open", async () => {
  const w = await world();
  const some = (path) => path !== "projects/stuck/about.md";
  const table = w.stalls.owned("forge", some, NOW);
  assert.equal(table.some((each) => each.path === "projects/stuck/about.md"), false);
  assert.deepEqual(table, w.fromNotes(() => w.stalls.owned("forge", some, NOW)));

  // A step that only the lifecycle sheet says is told to whoever may open the sheet.
  const sheet = "projects/acting/lifecycle.csv";
  w.store.rows.put([{ id: "row-sheet", path: sheet, noteId: "0199a000-0000-7000-8000-00000000ffff", etag: "s1", uploaded: 1, size: 9, kind: "file", at: NOW }]);
  const text = "id,step,type,owner,approvers,state,due,approved,waiting_on\nb,Secret step,blocking,forge,,active,2026-12-26 11:00 AM ET,,\n";
  w.store.facts.projectSheetSaved({ path: sheet, etag: "s1", text });
  w.store.apps.of("projects").app.lifecycleAsks.saved({ path: sheet, text });
  const stepFor = (sees) => w.stalls.owned("forge", sees, NOW).find((each) => each.path === "projects/acting/about.md").step;
  assert.equal(stepFor(everyone), "Secret step");
  assert.equal(stepFor((path) => path !== sheet), null);
});

test("a check-in opens no project note", async () => {
  const w = await world();
  w.stalls.owned("forge", everyone, NOW);
  assert.equal(w.openedBy(() => w.stalls.owned("forge", everyone, NOW + 1)), 0);
  assert.ok(w.openedBy(() => w.fromNotes(() => w.stalls.owned("forge", everyone, NOW + 2))) > 0, "as it did before");
});

test("a table that can't answer leaves it to the notes", async () => {
  const w = await world();
  const before = w.stalls.owned("forge", everyone, NOW);
  assert.ok(before.length > 0);
  for (const broken of [() => null, () => { throw new Error("unreadable"); }]) {
    const { projectRows } = w.store.facts;
    w.store.facts.projectRows = broken;
    assert.deepEqual(w.stalls.owned("forge", everyone, NOW), before);
    w.store.facts.projectRows = projectRows;
  }
});

test("the same stall alerts as from the notes, with only projects still going opened", async (t) => {
  // The store notes the time it first looks, and alerts nothing that was late before it. By the real clock, these steps
  // stop being later than that at 2:00 PM ET on Dec 26.
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const late = "ship,forge,2026-12-26 2:00 PM ET";
  const more = {
    "projects/late/about.md": note("status: in progress\nowner: forge\narea: areas/shop", late),
    "projects/late-paused/about.md": note("status: paused\nowner: forge", late),
    "projects/late-over/about.md": note("status: finished\nowner: forge", late),
    "projects/backlog/late/about.md": note("status: in progress\nowner: forge", late),
    "projects/late/part/about.md": note("status: in progress\nowner: forge", late),
  };
  const LATE = ["projects/late/about.md"];
  const at = Date.parse("2026-12-27T03:00:00Z");
  const run = async (from) => {
    const w = await world();
    for (const [path, body] of Object.entries(more)) await w.save(path, body);
    w.store.facts.projectRows({}, everyone);
    let next;
    const work = () => (next = w.stalls.run(at));
    const opened = w.openedBy(() => (from === "table" ? work() : w.fromNotes(work)));
    return { next, stalls: w.stalls.stalls(), opened };
  };
  const table = await run("table");
  assert.deepEqual(table.stalls.map((each) => each.path).sort(), LATE);
  const notes = await run("notes");
  assert.deepEqual(table, notes);
});
