// A folder's dragged order and Sort setting written in the object (`src/workspaceStore/arrangeWrites.js`), through
// `serveWorkspaceStore` over real rows and rules. The caller is judged here: a hidden folder answers as an absent one
// and a hidden row keeps its place without being named.
//
// Sabotage: drop the `judge.sees` check and "a hidden row keeps its place" fails; drop `touched` in `serveWrites.js`
// and "the open trees are told" fails; drop the `ARRANGED` loop in `rows.js` `writeRow` and "no push undoes an order" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { ARRANGE_MAX } from "../src/workspaceStore/arrangeWrites.js";
import { durableSqlite } from "./durableSqlite.mjs";

const WS = "ws_one";
const ROWS = [
  { id: "d", path: "projects", kind: "folder", at: 1 },
  { id: "in", path: "projects/launch", kind: "folder", at: 1, sort: "name-desc" },
  { id: "hid", path: "projects/secret", kind: "folder", at: 1, sort: "name-desc" },
  { id: "a", path: "projects/a.md", kind: "file", at: 1 },
  { id: "b", path: "projects/b.md", kind: "file", at: 1 },
  { id: "p", path: "projects/private.md", kind: "file", at: 1, order: 990 },
  { id: "o", path: "other", kind: "folder", at: 1, sort: "name-desc" },
];
const RULES = {
  etag: "r1",
  accessVersion: 1,
  folders: [
    { prefix: "projects", visibility: "team" },
    { prefix: "projects/secret", visibility: "private" },
  ],
  notes: [{ path: "projects/private.md", visibility: "private" }],
};

function world() {
  const { sql, transact } = durableSqlite();
  const rows = workspaceRows(sql);
  rows.pinWorkspace(WS);
  rows.put(ROWS);
  rows.putRules(RULES);
  rows.setHome("object");
  const mirror = mirrorOutbox(sql);
  const told = [];
  const store = { sql, rows, objects: texObjects(sql), members: workspaceMembers(sql), mirror, transact, flushMirror: async () => ({ done: true }), mirrorSoon: () => {}, onTreeChange: (change) => told.push(change) };
  const held = (id) => rows.get([id])[0];
  store.facts = workspaceFacts(sql, store.objects);
  const call = async (op, fields) => {
    const response = await serveWorkspaceStore(store, new Request("https://object.test/", {
      method: "POST",
      headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
      body: JSON.stringify({ workspaceId: WS, scope: "team", ...fields }),
    }));
    return { status: response.status, ...(await response.json()) };
  };
  const arrange = fields => call("ws.write.arrange", fields);
  const job = (job, path, scope = "team") => call("ws.write.folderJob", { job, path, scope });
  const survey = () => call("ws.facts", { ask: "folderSurvey", audience: "member" });
  return { rows, mirror, told, held, arrange, job, survey };
}

test("an order is written in steps of ten, notes and folders alike, with nothing for the mirror", async () => {
  const w = world();
  const answer = await w.arrange({ folder: "projects", order: ["projects/b.md", "projects/launch", "projects/a.md"], sort: "custom" });
  assert.equal(answer.ok, true);
  assert.deepEqual(["b", "in", "a"].map((id) => w.held(id).order), [0, 10, 20]);
  assert.equal(w.held("d").sort, "custom");
  assert.equal(w.mirror.pending(10).length, 0);
});

test("the open trees are told which rows changed", async () => {
  const w = world();
  await w.arrange({ folder: "projects", order: ["projects/b.md"], sort: "custom" });
  assert.deepEqual(w.told.flatMap((change) => change.paths).sort(), ["projects", "projects/b.md"]);
});

test("a hidden row keeps its place and is not counted, and one that is gone is passed over", async () => {
  const w = world();
  const answer = await w.arrange({ folder: "projects", order: ["projects/private.md", "projects/secret", "projects/gone.md", "projects/a.md"] });
  assert.equal(answer.written, 1);
  assert.equal(w.held("p").order, 990);
  assert.equal(w.held("hid").order, null);
  assert.equal(w.held("a").order, 30);
});

test("a folder the caller cannot see answers as an absent one, and nothing is written", async () => {
  const w = world();
  for (const folder of ["projects/secret", "nowhere", "projects/a.md"]) {
    const { status, ...answer } = await w.arrange({ folder, sort: "custom" });
    assert.deepEqual([folder, answer.ok, answer.code], [folder, false, "NOT_FOUND"]);
  }
  assert.equal(w.held("hid").sort, "name-desc");
  assert.equal(w.told.length, 0);
});

test("Apply to folders inside clears only the visible folders beneath", async () => {
  const w = world();
  await w.arrange({ folder: "projects", sort: "edited-desc", inside: true });
  assert.deepEqual(["d", "in", "hid", "o"].map((id) => w.held(id).sort), ["edited-desc", null, "name-desc", "name-desc"]);
  // From the top level, by somebody who sees all of it.
  await w.arrange({ folder: "", inside: true, scope: "private" });
  assert.deepEqual([w.held("hid").sort, w.held("o").sort], [null, null]);
});

test("no push undoes an order or a setting, however new, and the rest of the pushed row lands", async () => {
  const w = world();
  // Moved in the object and confirmed by Convex, then arranged: the job set in Convex after that must still land.
  const moved = w.rows.originate({ id: "in", fields: { role: null } }, 100);
  await w.arrange({ folder: "projects", order: ["projects/b.md", "projects/launch"] });
  await w.arrange({ folder: "projects/launch", sort: "custom" });
  const later = Date.now() + 60_000;
  w.rows.put([{ ...ROWS[1], sort: undefined, role: "projects", at: later, objectAt: moved.at }]);
  assert.deepEqual([w.held("in").role, w.held("in").order, w.held("in").sort], ["projects", 10, "custom"]);
  // Nor one that has seen the object's latest change to the row.
  const saved = w.rows.originate({ id: "b", fields: { etag: "e2" } }, later);
  w.rows.put([{ ...ROWS[4], etag: "e2", order: 70, at: later + 1, objectAt: saved.at }]);
  assert.equal(w.held("b").order, 0);
  // A whole copy keeps them too, and drops a row it does not name as before.
  w.rows.snapshot({ epoch: "e", last: true, rows: ROWS.filter((row) => row.id !== "a").map((row) => ({ ...row, at: later + 2, objectAt: later + 2 })) });
  assert.deepEqual([w.held("b").order, w.held("in").sort, w.held("a")], [0, "custom", undefined]);
});

test("away from its object, a workspace's rows are the control plane's to order", async () => {
  const w = world();
  await w.arrange({ folder: "projects/launch", sort: "edited-desc" });
  w.rows.setHome("dual");
  w.rows.put([{ ...ROWS[1], sort: "custom", order: 30, at: 5 }]);
  assert.deepEqual([w.held("in").sort, w.held("in").order], ["custom", 30]);
});

test("an arrangement that arrives after the workspace left its object is refused, and marks nothing", async () => {
  const w = world();
  w.rows.setHome("dual");
  const answer = await w.arrange({ folder: "projects", order: ["projects/b.md"] });
  assert.deepEqual([answer.ok, answer.code], [false, "NOT_HOME"]);
  w.rows.put([{ ...ROWS[4], order: 30, at: Date.now() + 60_000 }]);
  assert.equal(w.held("b").order, 30);
});

test("a workspace moving onto its object: the last copy lands, but not over what was arranged there meanwhile", async () => {
  const w = world();
  // `b` was dragged in Convex just before the move, and `a` in the object just after it.
  await w.arrange({ folder: "projects", order: ["projects/launch", "projects/a.md"] });
  const at = Date.now() + 60_000;
  w.rows.snapshot({ epoch: "e", last: true, mode: "merge", rows: [{ ...ROWS[3], order: 70, at }, { ...ROWS[4], order: 30, at }, { ...ROWS[1], sort: "custom", order: 80, at }] });
  assert.deepEqual([w.held("a").order, w.held("b").order], [10, 30]);
  // Only the order was set here, so the setting is still the copy's.
  assert.deepEqual([w.held("in").order, w.held("in").sort], [0, "custom"]);
});

test("a level sent again writes only the rows whose place changed", async () => {
  const w = world();
  await w.arrange({ folder: "projects", order: ["projects/a.md", "projects/b.md", "projects/launch"], sort: "custom" });
  w.told.length = 0;
  assert.equal((await w.arrange({ folder: "projects", order: ["projects/b.md", "projects/a.md", "projects/launch"], sort: "custom" })).written, 2);
  assert.equal((await w.arrange({ folder: "projects", order: ["projects/b.md", "projects/a.md", "projects/launch"], sort: "custom" })).written, 0);
  assert.deepEqual(w.told.flatMap((change) => change.paths).sort(), ["projects/a.md", "projects/b.md"]);
});

test("a call that is not an arrangement of one folder's own rows is refused", async () => {
  const w = world();
  const bad = [
    { folder: "projects" },
    { folder: "projects", order: ["projects/a.md", "projects/a.md"] },
    { folder: "projects", order: ["other"] },
    { folder: "projects", order: ["projects/launch/deep.md"] },
    { folder: "projects", order: Array.from({ length: ARRANGE_MAX + 1 }, (_, i) => `projects/${i}.md`) },
    { folder: "projects", sort: "size" },
    { folder: "", sort: "custom" },
    { folder: "projects", sort: "custom", scope: "public" },
  ];
  for (const fields of bad) assert.equal((await w.arrange(fields)).status, 422, JSON.stringify(fields).slice(0, 80));
  assert.equal(w.held("a").order, null);
});

test("a job follows a folder through a pushed move and a full copy without freezing its other fields", async () => {
  const w = world();
  assert.deepEqual(await w.job("projects", "other", "private"), { status: 200, ok: true });
  assert.deepEqual(w.told.flatMap(change => change.paths).sort(), ["other", "projects"]);
  assert.equal(w.mirror.pending(10).length, 0);
  const moved = ROWS.map(row => row.id === "o" ? { ...row, path: "new", sort: "custom", at: 2 } : { ...row, at: 2 });
  w.rows.put(moved);
  assert.deepEqual([w.held("o").role, w.held("o").path, w.held("o").sort], ["projects", "new", "custom"]);
  assert.equal(w.held("d").role, "none");
  w.rows.snapshot({ epoch: "e", last: true, rows: moved });
  assert.deepEqual([w.held("o").role, w.held("d").role], ["projects", "none"]);
  w.rows.setHome("dual");
  assert.equal((await w.job("projects", "projects")).code, "NOT_HOME");
  assert.equal((await w.survey()).served, false);
  w.rows.put(moved);
  assert.equal(w.held("o").role, null);
});

test("a job cannot change a hidden holder or be given to a hidden target", async () => {
  const w = world();
  for (const path of ["projects/secret", "projects/a.md", "absent"]) assert.equal((await w.job("clients", path)).code, "FILE_NOT_FOUND");
  assert.equal((await w.job("clients", "projects/secret", "private")).ok, true);
  assert.equal((await w.job("clients", "projects/launch")).code, "FILE_NOT_FOUND");
  assert.equal((await w.job("clients", null)).code, "FILE_NOT_FOUND");
  assert.equal(w.held("hid").role, "clients");
  assert.equal((await w.job("clients", null, "private")).ok, true);
  assert.equal(w.held("hid").role, "none");
  assert.equal((await w.job("projects", null)).code, "PATH_INVALID");
  assert.equal((await w.job("website", "projects")).code, "PATH_INVALID");
  assert.equal((await w.job("clients", "projects")).code, "DESTINATION_EXISTS");
});

test("survey filters hidden jobs and folders and still resolves jobs deeper than the suggestion limit", async () => {
  const w = world();
  w.rows.put([
    { id: "deep", path: "projects/launch/a", at: 3, kind: "folder" },
    { id: "deeper", path: "projects/launch/a/b", at: 3, kind: "folder", role: "clients" },
    { ...ROWS[2], role: "teams", at: 3 },
  ]);
  const result = await w.survey();
  assert.equal(result.served, true);
  assert.equal(result.jobs.teams, null);
  assert.equal(result.jobs.clients, "projects/launch/a/b");
  assert.deepEqual(result.folders.filter(row => row.path.startsWith("projects")), [
    { path: "projects" }, { path: "projects/launch" }, { path: "projects/launch/a" },
  ]);
});
