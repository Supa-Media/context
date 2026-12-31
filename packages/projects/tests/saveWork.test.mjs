/**
 * The work behind a save, and the owner's passes, over a stand-in workspace (the gateway's `projects/workspace.js`).
 *
 * Sabotage, confirmed: the tier not passed on, after an app's save or a tool's; the writer's word lost from the log; either
 * batch limit raised, or a pass that forgets what it wrote before it settles copies; roots without the folder job; front
 * matter that can't be read taken as missing fields, and a refusal taken as "no other front note". Each fails its test.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { idWork } from "../idWork.js";
import { lifecycleWork } from "../lifecycleWork.js";
import { projectRootsOf } from "../roots.js";

const never = () => false;
const ids = idWork(never);
const lifecycles = lifecycleWork(never);
const SHEET = "id:text,step:text,type:text,owner:text,approvers:text,done when:text\nbrief,Write,blocking,project owner,,done\n";
const project = (id) => `---\n${id === null ? "" : `id: ${id}\n`}status: active\nowner: Ana\npriority: P1\nbuilder: Ana\n---\n# One\n`;

function workspace(files, more = {}) {
  const store = new Map(Object.entries(files));
  const seen = { beside: [], said: [], made: [], replaced: [] };
  let n = 100;
  const text = (path) => ({ size: 1, text: async () => store.get(path) });
  return Object.assign(seen, {
    store,
    notes: {
      workspace: "ws_one", name: "supa", writer: "Ana", asks: true, writes: true, judges: true, batch: 2,
      folderFor: async () => null,
      properties: async () => [],
      get: async (path) => (store.has(path) ? text(path) : null),
      current: async (path) => (store.has(path) ? { text: store.get(path), etag: "e" } : null),
      replace: async (path, _etag, next) => void (seen.replaced.push(path), store.set(path, next)),
      beside(target, note) {
        seen.beside.push(note);
        return { mayCopy: () => true, create: async (made) => (seen.made.push(target), store.set(target, made), true) };
      },
      writerFor: async () => "Ana",
      later() {},
      said: (event, fields) => seen.said.push({ event, ...fields }),
      numbers: async ({ count = 1 }) => Array.from({ length: count }, () => (n += 1)),
      holding: async () => [],
      all: async () => ({ projects: [] }),
      ...more,
    },
  });
}

test("a project an app's save made gets its lifecycle at the tier that save left on the note", async () => {
  const path = "projects/one/about.md";
  const at = workspace({ [path]: project(null), "projects/lifecycle.csv": SHEET });
  const done = await ids.afterSave(at.notes, { path, committed: { text: project(null), etag: "e" }, before: null, tier: "private", by: "team" });
  assert.equal(done, "stamped");
  assert.deepEqual(at.beside, [{ path, tier: "private" }]);
  assert.deepEqual(at.made, ["projects/one/lifecycle.csv"]);
  assert.deepEqual(at.said.find(({ event }) => event === "lifecycle_written"), { event: "lifecycle_written", by: "team" });
});

test("a project a tool's save made gets its lifecycle at that save's tier too", async () => {
  const path = "projects/one/about.md";
  const at = workspace({ [path]: project("SUPA-1"), "projects/lifecycle.csv": SHEET });
  await lifecycles.newLines(at.notes, { path, tier: "private", content: project("SUPA-1"), by: "team" });
  assert.deepEqual(at.beside, [{ path, tier: "private" }]);
  assert.equal(at.said.at(-1).by, "team");
});

test("with nobody's access to judge by, an app's save gets its id and no lifecycle", async () => {
  const path = "projects/one/about.md";
  const at = workspace({ [path]: project(null), "projects/lifecycle.csv": SHEET }, { judges: false });
  assert.equal(await ids.afterSave(at.notes, { path, committed: { text: project(null), etag: "e" }, before: null }), "stamped");
  assert.deepEqual(at.made, []);
});

test("one pass writes no more notes than the host's batch, and says where to go on", async () => {
  const paths = ["a", "b", "c"].map((name) => `projects/${name}/about.md`);
  const at = workspace({ ...Object.fromEntries(paths.map((path) => [path, project(null)])), "projects/lifecycle.csv": SHEET });
  at.notes.all = async () => ({ projects: paths.map((path, created) => ({ path, created, id: null })) });
  const numbered = await ids.fillPage(at.notes);
  assert.equal(numbered.numbered, 2);
  assert.ok(numbered.after);
  const sheets = workspace({ ...Object.fromEntries(paths.map((path) => [path, project("SUPA-1")])), "projects/lifecycle.csv": SHEET }, { all: at.notes.all });
  const written = await lifecycles.fillPage(sheets.notes);
  assert.equal(written.written, 2);
  assert.ok(written.after);
});

test("copies are settled with what is left of the batch once the pass has numbered", async () => {
  const about = (name) => `projects/${name}/about.md`;
  const at = workspace({ [about("new")]: project(null), [about("first")]: project("SUPA-1"), [about("copy1")]: project("SUPA-1"), [about("copy2")]: project("SUPA-1") });
  const held = ["first", "copy1", "copy2"];
  at.notes.all = async () => ({
    projects: [...held.map((name, created) => ({ path: about(name), created, id: "SUPA-1" })), { path: about("new"), created: 9, id: null }],
    repeats: [{ id: "SUPA-1", notes: held.map((name, i) => ({ path: about(name), created: i * 2 })) }],
    off: { at: 1, last: 5 },
  });
  const done = await ids.fillPage(at.notes);
  assert.deepEqual(at.replaced, [about("new"), about("copy1")]);
  assert.equal(done.numbered, 1);
  assert.equal(done.more, true);
});

test("the folder that does the projects job counts as one, whatever its name", async () => {
  const { notes } = workspace({}, { folderFor: async (job) => (job === "projects" ? "work/clients" : null) });
  assert.ok((await projectRootsOf(notes)).includes("work/clients"));
  assert.ok(!(await projectRootsOf(workspace({}).notes)).includes("work/clients"));
});

test("front matter that can't be read is no missing field, and a refusal names nothing", async () => {
  const paths = ["projects/bad/about.md", "projects/gap/about.md"];
  const { notes } = workspace({}, {
    all: async () => ({ projects: paths.map((path) => ({ path })) }),
    properties: async () => [{ path: paths[0], properties: null }, { path: paths[1], properties: { owner: "Ana" } }],
  });
  assert.deepEqual((await lifecycles.missingFields(notes, { roots: ["projects"] })).map(({ path }) => path), [paths[1]]);
  notes.properties = async () => null;
  assert.deepEqual(await lifecycles.missingFields(notes, { roots: ["projects"] }), []);
});

test("where the workspace won't say what else the folder holds, a save gives no id", async () => {
  const asked = { path: "projects/one/about.md", content: project(null), stored: null };
  assert.match(await ids.onWrite(workspace({}).notes, asked), /^id: SUPA-101$/m);
  assert.equal(await ids.onWrite(workspace({}, { properties: async () => null }).notes, asked), asked.content);
});
