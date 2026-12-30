// A folder's dragged order and Sort setting written in the object (`src/workspaceStore/arrangeWrites.js`), through
// `serveWorkspaceStore` over real rows and rules. The caller is judged here: a hidden folder answers as an absent one
// and a hidden row keeps its place without being named.
//
// Sabotage: drop the `judge.sees` check and "a hidden row keeps its place" fails; drop `touched` in `serveWrites.js`
// and "the open trees are told" fails; write with `rows.put` instead of `originate` and "an older push" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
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
  const mirror = mirrorOutbox(sql);
  const told = [];
  const store = { sql, rows, objects: texObjects(sql), members: workspaceMembers(sql), mirror, transact, flushMirror: async () => ({ done: true }), mirrorSoon: () => {}, onTreeChange: (change) => told.push(change) };
  const held = (id) => rows.get([id])[0];
  const arrange = async (fields) => {
    const response = await serveWorkspaceStore(store, new Request("https://object.test/", {
      method: "POST",
      headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.write.arrange" })) },
      body: JSON.stringify({ workspaceId: WS, scope: "team", ...fields }),
    }));
    return { status: response.status, ...(await response.json()) };
  };
  return { rows, mirror, told, held, arrange };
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

test("an older push from the control plane does not undo an order or a setting", async () => {
  const w = world();
  await w.arrange({ folder: "projects", order: ["projects/b.md", "projects/a.md"], sort: "custom" });
  w.rows.put([{ ...ROWS[0], at: 2, objectAt: 0 }, { ...ROWS[3], at: 2, objectAt: 0 }]);
  assert.equal(w.held("d").sort, "custom");
  assert.equal(w.held("a").order, 10);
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
