// The workspace object itself, not an index opened by hand: a note's rows in each of its two indexes are written inside
// `transactionSync`, whatever the build is doing (`workspaceStore.js` passes it to both).
// Sabotage: drop `together: allOrNone(this.state.storage)` from either index in `src/workspaceStore.js` → its test fails.
import assert from "node:assert/strict";
import test from "node:test";
import { FTS_TABLE } from "../src/search/d1/project.js";
import { MEANING_DIMENSIONS } from "../src/search/meaning/embed.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { durableSqlite } from "./durableSqlite.mjs";

const ID = `0190a0b1-0000-7000-8000-${"1".padStart(12, "0")}`;
const KEY = `notes/${ID}.md`;
const WRITES = /^\s*(?:INSERT(?: OR \w+)? INTO|DELETE FROM|UPDATE)\s+(\w+)/i;

/** A workspace object over node's SQLite that says which tables were written, and whether inside a transaction. */
function workspace() {
  const { sql: plain, transact } = durableSqlite();
  let open = 0;
  let writes = [];
  const sql = {
    exec(query, ...binds) {
      const table = WRITES.exec(query)?.[1];
      if (table) writes.push({ table, inside: open > 0 });
      return plain.exec(query, ...binds);
    },
  };
  const transactionSync = (work) =>
    transact(() => {
      open += 1;
      try {
        return work();
      } finally {
        open -= 1;
      }
    });
  const state = {
    id: { toString: () => "object-id-indexes" },
    storage: { sql, transactionSync, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (work) => work.catch(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const AI = { run: async (_model, { text }) => ({ data: text.map((words) => Array.from({ length: MEANING_DIMENSIONS }, (_, n) => ((words.length + n) % 7) - 3)) }) };
  const store = new WorkspaceStore(state, { AI }).ready();
  let at = 10;
  let access = 0;
  return {
    store,
    save: (text) => store.objects.put(KEY, new TextEncoder().encode(text)),
    place: (path) => store.rows.put([{ id: "r1", noteId: ID, path, kind: "file", storageKey: KEY, at: (at += 1) }]),
    share: (folders) => store.rows.putRules({ etag: `m${(access += 1)}`, accessVersion: access, folders, notes: [] }),
    /** Build, and say which of `tables` were written and which of those writes ran outside a transaction. */
    async built(build, tables) {
      writes = [];
      await build();
      const ours = writes.filter(({ table }) => tables.includes(table));
      return { written: ours.length > 0, outside: ours.filter(({ inside }) => !inside).map(({ table }) => table) };
    },
  };
}

/** Every change a build answers: a new note, an edit, a folder shared, a rename and a deletion. */
async function follow(w, build, tables) {
  const long = (word) => `# Plan\n\n${Array.from({ length: 300 }, (_, n) => `${word} ${n}`).join(" ")}\n`;
  const steps = {
    "a new note": async () => (await w.save(long("tulip")), w.place("plans/a.md")),
    "an edit": () => w.save(long("tulip").replace("tulip 200", "iris 200")),
    "a folder shared": () => w.share([{ prefix: "plans", visibility: "team" }]),
    "a rename": () => w.place("plans/b.md"),
    "a deletion": () => w.store.rows.remove(["r1"], 99),
  };
  // An index waits for the workspace's rules; its first build then empties every table once, before it holds a note.
  w.share([]);
  await build();
  for (const [name, change] of Object.entries(steps)) {
    await change();
    const { written, outside } = await w.built(build, tables);
    assert.equal(written, true, `${name} is written`);
    assert.deepEqual(outside, [], `${name} is written inside a transaction`);
  }
}

test("the workspace object writes a note's word index rows inside a transaction", async () => {
  const w = workspace();
  await follow(w, () => w.store.search.catchUp(), ["notes", ...Object.values(FTS_TABLE), "ws_search_chunks", "ws_search_held"]);
});

test("the workspace object writes a note's meaning index rows inside a transaction", async () => {
  const w = workspace();
  await follow(w, () => w.store.meaning.catchUp(), ["ws_meaning_passages", "ws_meaning_held"]);
});

test("a real workspace projects note properties and links during the save, before any read", async () => {
  const w = workspace();
  w.place("projects/app/about.md");
  for (const table of ["ws_facts", "ws_links"]) {
    const result = await w.built(() => w.save(`---\nstatus: ${table}\n---\n[[${table}]]`), [table]);
    assert.deepEqual(result, { written: true, outside: [] }, table);
  }
  const repeated = await w.built(() => w.save("---\nstatus: done\n---\n[[ws_links]]"), ["ws_links"]);
  assert.deepEqual(repeated, { written: false, outside: [] }, "an unchanged link needs no write");
});
