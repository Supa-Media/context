// The workspace object's word index writes only the chunks an edit changed (src/workspaceStore/searchIndex.js `keep`):
// after any edit, rename or change of tier it holds exactly what an index built from nothing holds, and a chunk whose
// words did not change is not written.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { savepoints } from "./durableSqlite.mjs";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceSearch } from "../src/workspaceStore/searchIndex.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

const TEAM = "notes_team_fts";
const PRIVATE = "notes_private_fts";
const ID = "0199a000-0000-7000-8000-000000000001";
const KEY = `notes/${ID}.md`;

function world() {
  const db = new DatabaseSync(":memory:");
  let writes = [];
  let stopAt = 0;
  const sql = {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      if (!/^(SAVEPOINT|RELEASE|ROLLBACK)/.test(query) && stopAt > 0 && (stopAt -= 1) === 0) throw new Error("a write that stops");
      const { changes } = statement.run(...binds);
      if (changes > 0) writes.push(query.trim());
      return { toArray: () => [] };
    },
  };
  let at = 1_000;
  const objects = texObjects(sql, { now: () => (at += 1) });
  const rows = workspaceRows(sql);
  const place = (path) => rows.put([{ id: "r1", noteId: ID, path, kind: "file", storageKey: KEY, at: (at += 1) }]);
  let access = 0;
  const share = (folders) => rows.putRules({ etag: `m${(access += 1)}`, accessVersion: access, folders, notes: [] });
  const search = workspaceSearch(sql, { rows, objects, together: savepoints(sql) });
  const query = (text, ...binds) => sql.exec(text, ...binds).toArray();
  return {
    objects,
    place,
    share,
    search,
    query,
    /** Catch up with the `n`th write failing: whether there was one. */
    stopped(n) {
      stopAt = n;
      try {
        search.catchUp();
        return false;
      } catch (error) {
        assert.equal(error.message, "a write that stops");
        return true;
      } finally {
        stopAt = 0;
      }
    },
    /** Catch up, and say which statements wrote to a full-text table while it did. */
    catchUp() {
      writes = [];
      assert.equal(search.catchUp(), 0);
      return writes.filter((text) => /^(INSERT INTO|UPDATE|DELETE FROM) notes_(private|team)_fts\b/.test(text)).map((text) => text.split(" ")[0]);
    },
    /** Everything the index holds, less when each note was indexed and which rowids it was given. */
    held() {
      for (const table of [TEAM, PRIVATE]) db.exec(`INSERT INTO ${table} (${table}, rank) VALUES ('integrity-check', 1)`);
      const chunks = (table) => query(`SELECT path, ord, title, headings, tags, body FROM ${table} ORDER BY path, ord`).map((row) => ({ ...row }));
      const known = query("SELECT path, tbl, id FROM ws_search_chunks ORDER BY tbl, id").map((row) => `${row.path} ${row.tbl} ${row.id}`);
      const real = [PRIVATE, TEAM].flatMap((table) => query(`SELECT path, rowid AS id FROM ${table} ORDER BY rowid`).map((row) => `${row.path} ${table} ${row.id}`));
      assert.deepEqual(known, real, "every chunk is known by its rowid, and no other is");
      return {
        team: chunks(TEAM),
        private: chunks(PRIVATE),
        notes: query("SELECT path, version, visibility, title, uploaded, chunks FROM notes ORDER BY path").map((row) => ({ ...row })),
        from: query("SELECT path, row_id FROM ws_search_held ORDER BY path").map((row) => ({ ...row })),
      };
    },
    answers(word) {
      const asked = search.search([TEAM, PRIVATE].map((table) => ({ table, match: `"${word}"`, prefix: "", limit: 50 })));
      assert.equal(asked.served, true);
      return asked.answers.map((found) => found.map(({ path, ord, score, snippet }) => ({ path, ord, score: Number(score).toPrecision(9), snippet })).sort((a, b) => a.ord - b.ord));
    },
  };
}

/** The same note, indexed for the first time. */
async function fresh(path, folders, text) {
  const made = world();
  made.share(folders);
  made.place(path);
  await made.objects.put(KEY, text);
  made.catchUp();
  return made;
}

const line = (n) => `Paragraph ${n} says a few ordinary words about lantern ${n % 9} and who carries it by when.`;
const long = (n, title = "Plan") => `# ${title}\n\n${Array.from({ length: n }, (_, i) => line(i)).join("\n\n")}\n`;
const SHARED = [{ prefix: "plans", visibility: "team" }];

// Sabotage, each fails here: leave the headings out of the comparison; leave out the removal of chunks past the note's end;
// leave out the removal from the other tier's table.
test("after every kind of change the index holds and answers what one built from nothing does", { skip }, async () => {
  const kept = world();
  let path = "plans/a.md";
  let folders = SHARED;
  let text = long(200);
  kept.share(folders);
  kept.place(path);
  await kept.objects.put(KEY, text);
  kept.catchUp();
  const steps = [
    ["a word changed in the middle", () => (text = text.replace("Paragraph 100 says", "Paragraph 100 zebra says"))],
    ["a line added at the end", () => (text += "\nzebra last\n")],
    ["a passage inserted near the top", () => (text = text.replace(line(2), `${line(2)}\n\nA new zebra passage, put in here.`))],
    ["a new title over the same words", () => (text = text.replace("# Plan", "# Zebra"))],
    ["a heading below the title, and nothing else", () => (text = text.replace(line(50), `## Lamps\n${line(50)}`))],
    ["that heading renamed", () => (text = text.replace("## Lamps", "## Zebra lamps"))],
    ["a tag added", () => (text = `---\ntags: [zebra]\n---\n${text}`)],
    ["renamed", () => kept.place((path = "plans/zebra lamp.md"))],
    ["made private with the same text", () => kept.share((folders = []))],
    ["shared again with the same text", () => kept.share((folders = SHARED))],
    ["narrowed to a group, which the private table holds", () => kept.share((folders = [{ prefix: "plans", visibility: "@leads" }]))],
    ["made private and changed at once", () => {
      kept.share((folders = []));
      text = text.replace("Paragraph 5 says", "Paragraph 5 zebra says");
    }],
    ["renamed and shared at once", () => {
      kept.place((path = "plans/b.md"));
      kept.share((folders = SHARED));
    }],
    ["cut to one line", () => (text = "# Plan\n\nzebra\n")],
    ["emptied", () => (text = "")],
    ["long again", () => (text = long(150, "Zebra"))],
  ];
  for (const [name, change] of steps) {
    const before = text;
    change();
    if (text !== before) await kept.objects.put(KEY, text);
    kept.catchUp();
    const other = await fresh(path, folders, text);
    assert.deepEqual(kept.held(), other.held(), name);
    for (const word of ["zebra", "lantern"]) assert.deepEqual(kept.answers(word), other.answers(word), `${name}: ${word}`);
  }
});

// Sabotage: take the comparison out of `keep` and every chunk is written.
test("only the chunks whose words changed are written", { skip }, async () => {
  const kept = await fresh("plans/a.md", SHARED, long(200));
  const chunks = kept.held().team.length;
  assert.ok(chunks >= 5, `a note of several chunks (${chunks})`);
  const rowids = () => kept.query(`SELECT rowid AS id FROM ${TEAM} ORDER BY ord`).map((row) => row.id);
  const were = rowids();

  await kept.objects.put(KEY, `${long(200)}one more line\n`);
  assert.deepEqual(kept.catchUp(), ["UPDATE"], "an added last line writes the last chunk");

  await kept.objects.put(KEY, `${long(200)}one more line\n`);
  assert.deepEqual(kept.catchUp(), [], "the same text saved again writes none");

  await kept.objects.put(KEY, `${long(200, "Other")}one more line\n`);
  assert.deepEqual(kept.catchUp(), Array(chunks).fill("UPDATE"), "a new title is on every chunk");
  assert.deepEqual(rowids(), were, "and each stays where it was");
});

test("a note made private leaves nothing in the team table, and a removed note leaves nothing at all", { skip }, async () => {
  const kept = await fresh("plans/a.md", SHARED, long(200));
  kept.share([]);
  kept.catchUp();
  assert.equal(kept.held().team.length, 0);
  assert.deepEqual(kept.answers("lantern")[0], []);
  await kept.objects.delete(KEY);
  kept.catchUp();
  assert.deepEqual(kept.held(), { team: [], private: [], notes: [], from: [] });
});

// Sabotage: run `refresh` outside `together`, or `log.done` after it, and a write in between fails it.
test("a build that stops at any write leaves the note as it was or whole, and the next one goes on from there", { skip }, async () => {
  const before = long(120);
  const after = `${before.replace("Paragraph 60 says", "Paragraph 60 zebra says")}${long(60)}`;
  const starts = [
    ["changed", async (kept) => await kept.objects.put(KEY, after)],
    ["new", async (kept) => (await kept.objects.delete(KEY), kept.catchUp(), await kept.objects.put(KEY, after))],
    ["cut and renamed", async (kept) => (kept.place("plans/b.md"), await kept.objects.put(KEY, "# Plan\n\nshort\n"))],
  ];
  for (const [name, start] of starts) {
    for (let n = 1, more = true; more; n += 1) {
      const kept = await fresh("plans/a.md", SHARED, before);
      await start(kept);
      const was = kept.held();
      more = kept.stopped(n);
      if (!more) assert.ok(n > 5, `${name}: every write was stopped in turn (${n})`);
      else {
        assert.deepEqual(kept.held(), was, `${name}, write ${n}: as it was`);
        const [{ waiting }] = kept.query("SELECT (SELECT COUNT(*) FROM ws_search_dirty_rows) + (SELECT COUNT(*) FROM ws_search_dirty_keys) AS waiting");
        assert.ok(waiting > 0, `${name}, write ${n}: still on the log`);
      }
      // Moved and re-tiered before the next build: nothing of the old place is left in either table.
      kept.place("own/c.md");
      kept.catchUp();
      assert.deepEqual(kept.held(), (await fresh("own/c.md", SHARED, name === "cut and renamed" ? "# Plan\n\nshort\n" : after)).held(), `${name}, write ${n}: the next build`);
    }
  }
});
