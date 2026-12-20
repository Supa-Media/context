// The CTO sweep's Context reader (SUPA-266). Sabotage: route an idle paused bot to itself, count a bot outside the
// seat's reports, or read an about.md the glob did not list, and a test fails.
import assert from "node:assert/strict";
import test from "node:test";

import { liveDone, officeSnapshot, positionsUnder, queuedProjects, sheetPathsOf, verifiedLiveProjects } from "../src/orient/ctoSweepContext.js";

test("queuedProjects reads builder and assignee from about.md front matter, only for projects with a builder", async () => {
  const notes = {
    "projects/a/about.md": "---\nid: SUPA-1\nbuilder: forge\nassignee:\nstatus: in progress\n---\n# A",
    "projects/b/about.md": "---\nid: SUPA-2\nbuilder: workhorse\nassignee: workhorse\nstatus: waiting\nhold: Seyi\n---\n# B",
    "projects/c/about.md": "---\nid: SUPA-3\nstatus: waiting\n---\n# C",
    "projects/d/notes.md": "---\nbuilder: forge\n---",
  };
  const queue = await queuedProjects({
    listAbouts: async () => Object.keys(notes).join("\n"),
    read: async (path) => notes[path] ?? null,
  });
  assert.deepEqual(queue.map((q) => [q.id, q.path, q.builder, q.assignee, q.hold]), [["SUPA-1", "projects/a/about.md", "forge", "", ""], ["SUPA-2", "projects/b/about.md", "workhorse", "workhorse", "Seyi"]]);
});

test("queuedProjects is bounded by max", async () => {
  const notes = Object.fromEntries(["a", "b", "c"].map((p) => [`projects/${p}/about.md`, `---\nbuilder: forge\n---`]));
  const queue = await queuedProjects({ listAbouts: async () => Object.keys(notes).join("\n"), read: async (path) => notes[path], max: 2 });
  assert.equal(queue.length, 2);
});

const positions = [
  { id: "pos-3", parent: "pos-1", areas: ["devops/Architecture"], holder: { handle: "cto-bot" } },
  { id: "pos-6", parent: "pos-3", areas: ["devops/CI-CD", "devops/Deploys", "devops/PR checks"], holder: { handle: "ops-bot" }, obligations: { open: 0 } },
  { id: "pos-23", parent: "pos-3", areas: ["devops/Workhorse"], holder: { handle: "builder" }, obligations: { open: 2 } },
  { id: "pos-30", parent: "pos-23", areas: [], holder: { handle: "sub" }, obligations: { open: 0 } },
  { id: "pos-20", parent: "pos-1", areas: ["product"], holder: { handle: "pm-bot" }, obligations: { open: 4 } },
  { id: "project-closer", parent: "pos-3", areas: [], holder: { handle: "closer" } },
];

test("positions under the seat, at any depth, and not the seat itself", () => {
  assert.deepEqual([...positionsUnder(positions, "pos-3")].sort(), ["pos-23", "pos-30", "pos-6", "project-closer"]);
});

test("only engineering bots count; an awake bot is mailed at its own seat, a paused one at its manager's", () => {
  const office = {
    positions,
    bots: [
      { handle: "builder", positions: ["pos-23"], status: "online", owed: 0, lastActivityAt: 5 },
      { handle: "sub", positions: ["pos-30"], status: "paused", owed: 3, lastActivityAt: 1 },
      { handle: "pm-bot", positions: ["pos-20"], status: "online", owed: 9, lastActivityAt: 1 },
    ],
  };
  const log = { bots: [{ bot: "builder", flags: ["stalled"], oldest_open_ms: 99 }, { bot: "pm-bot", flags: ["stalled"] }] };
  const snap = officeSnapshot(office, log, { seat: "pos-3" });
  assert.deepEqual(snap.bots, [
    { bot: "builder", owner: "role:pos-23", openWork: true, lastActiveAt: 5 },
    { bot: "sub", owner: "role:pos-23", openWork: true, lastActiveAt: 1 },
  ]);
  assert.deepEqual(snap.obligations, [{ bot: "builder", owner: "role:pos-23", flags: ["stalled"], oldestOpenMs: 99 }]);
  assert.equal(snap.owners.main, "role:pos-6");
  assert.equal(snap.owners.deploys, "role:pos-6");
  assert.equal(snap.owners.closer, "role:project-closer");
  assert.equal(snap.owners.byBot.builder, "role:pos-23");
});

test("with no chart, everything falls back to the seat", () => {
  const snap = officeSnapshot(null, null, { seat: "pos-3" });
  assert.deepEqual(snap.bots, []);
  assert.equal(snap.owners.main, "role:pos-3");
  assert.equal(snap.owners.closer, "role:pos-3");
});

test("sheet paths are read off a glob answer, bounded", () => {
  const text = "3 notes match\n\nprojects/a/lifecycle.csv (120 bytes)\nprojects/b/c/lifecycle.csv\nnotes/x.md\nprojects/d/lifecycle.csv";
  assert.deepEqual(sheetPathsOf(text), ["projects/a/lifecycle.csv", "projects/b/c/lifecycle.csv", "projects/d/lifecycle.csv"]);
  assert.deepEqual(sheetPathsOf(text, 1), ["projects/a/lifecycle.csv"]);
});

const sheet = (liveState) => `id,step,type,owner,state\nS1,Brief,blocking,pm,done\nS6,Live,blocking,owner,${liveState}\n`;

test("a Live step is done only when its row says done", () => {
  assert.equal(liveDone(sheet("done")), true);
  assert.equal(liveDone(sheet("waiting")), false);
  assert.equal(liveDone("id,step,state\nS1,Brief,done\n"), false);
});

test("verified-live projects that are not finished; an unlisted about.md is never read", async () => {
  const notes = {
    "projects/a/lifecycle.csv": sheet("done"),
    "projects/a/about.md": "---\nid: SUPA-1\nstatus: active\n---\n",
    "projects/b/lifecycle.csv": sheet("done"),
    "projects/b/about.md": "---\nid: SUPA-2\nstatus: finished\n---\n",
    "projects/c/lifecycle.csv": sheet("waiting"),
    "projects/c/about.md": "---\nid: SUPA-3\nstatus: active\n---\n",
    "projects/d/lifecycle.csv": sheet("done"),
    "projects/d/about.md": "---\nid: SUPA-4\nstatus: active\n---\n",
  };
  const read = [];
  const projects = await verifiedLiveProjects({
    listSheets: async () => Object.keys(notes).filter((p) => p.endsWith(".csv")).join("\n"),
    listAbouts: async () => ["projects/a/about.md", "projects/b/about.md", "projects/c/about.md"].join("\n"),
    read: async (path) => (read.push(path), notes[path] ?? null),
  });
  assert.deepEqual(projects.map((p) => p.id), ["SUPA-1"]);
  assert.ok(!read.includes("projects/d/about.md"));
  assert.ok(!read.includes("projects/c/about.md"));
});
