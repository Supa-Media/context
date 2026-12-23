// What every call on a workspace object costs before it answers (SUPA-292, 2026-12-23): the held rules are parsed once
// while their stored text stands, and a walk of the files under a folder reads the columns it needs from the live
// files' own index.
//
// Sabotage: answer `rules()` from memory without comparing the stored text and "a rule changed under the memory"
// fails; read every live folder in the `jobs` ask, or ask `ws_seat_since` a seat at a time, and the last two fail; drop `WHERE gone = 0` from a walk, or a column from `LISTED`, and "every shape walks the same live files" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { orgChartAsWritten, registerOrgSource } from "../src/workspaceStore/orgChart.js";
import { FILE_SHAPES, workspaceRows } from "../src/workspaceStore/rows.js";
import { texObjects } from "../src/texStore/objects.js";
import { parsedRules } from "../src/workspaceStore/parsedRules.js";
import { judgeFor } from "../src/workspaceStore/serve.js";

const { DatabaseSync } = await import("node:sqlite").catch(() => ({ DatabaseSync: null }));
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function fresh() {
  const db = new DatabaseSync(":memory:");
  const asked = [];
  const sql = {
    exec(query, ...binds) {
      asked.push([query, binds]);
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
  return { db, sql, asked, rows: workspaceRows(sql) };
}

const rulesAt = (accessVersion, visibility) => ({ accessVersion, folders: [{ prefix: "areas", visibility: "team" }], notes: [{ path: "areas/Pay.md", visibility }] });
const file = (path, extra = {}) => ({ id: `r-${path}`, noteId: `n-${path}`, path, kind: "file", etag: "e1", size: 3, uploaded: 5, at: 1, ...extra });

test("rules are parsed once while their stored text stands", { skip }, () => {
  const { rows } = fresh();
  rows.putRules(rulesAt(1, "team"));
  assert.equal(rows.rules(), rows.rules());
  assert.equal(parsedRules(rows.rules()), parsedRules(rows.rules()));
  rows.putRules({ ...rulesAt(1, "private") }, "guest");
  assert.notEqual(rows.rules("guest"), rows.rules("member"), "the two audiences are kept apart");
  assert.equal(rows.rules("guest").notes[0].visibility, "private");
});

test("a rule changed under the memory, or rolled back, is the one judged by", { skip }, () => {
  const { db, rows } = fresh();
  const sees = () => judgeFor(rows, { scope: "team" }).sees({ path: "areas/pay.md" });
  rows.putRules(rulesAt(1, "team"));
  assert.equal(sees(), true);
  db.exec("BEGIN");
  rows.putRules(rulesAt(2, "private"));
  assert.equal(sees(), false, "a narrowing holds at once, and folded");
  db.exec("ROLLBACK");
  assert.equal(sees(), true);
  db.prepare("UPDATE ws_meta SET value = ? WHERE name = 'rules:member'").run(JSON.stringify(rulesAt(3, "private")));
  assert.equal(sees(), false, "whoever wrote it");
  db.exec("DELETE FROM ws_meta WHERE name = 'rules:member'");
  assert.equal(sees(), false, "no rules held: nothing is seen");
});

test("every shape walks the same live files, with what it says it carries", { skip }, () => {
  const { db, asked, rows } = fresh();
  const paths = ["areas/b/about.md", "areas/a/about.md", "areas/a/note.md", "areas/about.md", "areasx/about.md", "areas/a/notabout.md"];
  rows.put([...paths, "areas/gone/about.md"].map((path) => file(path)));
  rows.put([{ id: "f", path: "areas/about.md/about.md", kind: "folder", at: 1 }]);
  rows.remove(["r-areas/gone/about.md"], 2);
  const under = (shape) => rows.filesUnder("areas/", null, null, shape);
  const whole = under();
  assert.deepEqual(whole.map((row) => row.path), paths.filter((path) => path.startsWith("areas/")).sort());
  assert.deepEqual(under(FILE_SHAPES.LISTED), whole.map(({ path, noteId, storageKey, etag, size, uploaded }) => ({ path, noteId, storageKey, etag, size, uploaded })));
  assert.deepEqual(under(FILE_SHAPES.PATHS).map((row) => row.path), whole.map((row) => row.path));
  assert.deepEqual(under(FILE_SHAPES.ABOUTS).map((row) => row.path), ["areas/a/about.md", "areas/about.md", "areas/b/about.md"]);
  const planOf = ([query, binds]) => db.prepare(`EXPLAIN QUERY PLAN ${query}`).all(...binds).map((step) => step.detail).join(" ");
  assert.match(planOf(asked.at(-1)), /^SEARCH ws_rows USING COVERING INDEX ws_rows_abouts/);
  assert.match(planOf(asked.at(-2)), /^SEARCH ws_rows USING COVERING INDEX ws_rows_live_files /);
});

test("which folder does each job is read from the main folders and the ones given a job, never from every folder", { skip }, () => {
  const { db, sql, asked, rows } = fresh();
  const folder = (path, extra = {}) => ({ id: `f-${path}`, path, kind: "folder", at: 1, ...extra });
  rows.put([folder("areas"), folder("work"), folder("work/plans", { role: "projects" }), folder("gone"), ...Array.from({ length: 200 }, (_, n) => folder(`areas/a${n}`))]);
  rows.put([file("note.md")]);
  rows.remove(["f-gone"], 2);
  const facts = workspaceFacts(sql, texObjects(sql));
  const { jobs, roots } = facts.jobs({}, null, () => true);
  assert.deepEqual([jobs.areas, jobs.projects, roots], ["areas", "work/plans", ["areas", "work"]]);
  const [query, binds] = asked.findLast(([text]) => text.includes("ws_rows"));
  assert.equal(db.prepare(query).all(...binds).length, 3);
  assert.match(db.prepare(`EXPLAIN QUERY PLAN ${query}`).all(...binds)[0].detail, /ws_rows_jobs/);
});

test("the org chart asks as much for sixty seats as for one, and a new holder still starts a new time", { skip }, () => {
  const { sql, asked } = fresh();
  const seat = (n, actor = `bot-${n}`) => ({ id: `pos-${n}`, kind: "bot", actor, path: `organization/positions/pos-${n}.md`, areas: [] });
  let seats = [seat(1)];
  registerOrgSource(sql, { seats: () => seats });
  const cost = (now) => {
    orgChartAsWritten(sql, now);
    const from = asked.length;
    const chart = orgChartAsWritten(sql, now + 1);
    return [asked.length - from, chart.seats];
  };
  const [one] = cost(10);
  seats = Array.from({ length: 60 }, (_, n) => seat(n + 1));
  const [sixty, read] = cost(20);
  assert.equal(sixty, one);
  assert.deepEqual([read[0].since, read[59].since], [10, 20]);
  seats = [seat(1, "bot-new"), ...seats.slice(1)];
  assert.deepEqual(orgChartAsWritten(sql, 30).seats.slice(0, 2).map((each) => each.since), [30, 20]);
});
