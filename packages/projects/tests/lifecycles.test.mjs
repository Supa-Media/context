// A new project's lifecycle sheet, with a host made of plain functions: no gateway, store or session. The whole path is
// `apps/mcp/test/lifecycleOnCreate.test.mjs`.
import test from "node:test";
import assert from "node:assert/strict";

import { projectLifecycles, projectsLeavingOut } from "../lifecycles.js";
import { lifecycleCopy } from "../rules/newLifecycle.js";
import { noteProperties } from "../../sdk/properties.js";

const lifecycles = projectLifecycles({
  roots: ["projects"],
  projectPlace: (path, roots) => {
    const parts = path.split("/");
    if (!roots.includes(parts[0])) return null;
    if (parts.length === 2) return { kind: "note", folder: path };
    return parts.at(-1) === "about.md" ? { kind: "folder", folder: parts.slice(0, -1).join("/") } : null;
  },
  projectIdIn: (text) => noteProperties(text).id ?? null,
  sealed: (text) => text.startsWith("sealed"),
});

const ABOUT = "projects/menu/about.md";
const SHEET = "projects/menu/lifecycle.csv";
const TEMPLATE = "id,step,owner\nbrief,Write the brief,project owner\nlive,Live,project owner\n";
const NOTE = "---\nid: SUPA-1\nowner: Ada\n---\n# Menu\n";

function hostWith({ files = {}, audience = {}, ...over } = {}) {
  const read = [];
  const said = [];
  const host = {
    budget: { read: () => true, live: () => true, fits: () => true, consume: () => true },
    get: async (path) => (read.push(path), files[path] === undefined ? null : { size: files[path].length, text: async () => files[path] }),
    audience: () => ({ mayCopy: () => true, create: async (text) => ((files[SHEET] = text), true), ...audience }),
    said: (event, fields) => said.push([event, fields?.reason]),
    ...over,
  };
  return { host, files, read, said };
}

test("the copy goes beside the project's note, never in the archive", () => {
  assert.equal(lifecycles.pathFor(ABOUT), SHEET);
  assert.equal(lifecycles.pathFor("projects/quick.md"), "projects/quick.lifecycle.csv");
  assert.equal(lifecycles.pathFor("archive/projects/menu/about.md"), null);
  assert.equal(lifecycles.pathFor("areas/menu/about.md"), null);
});

test("the nearest template the host allows is copied, and one it doesn't allow is never opened", async () => {
  const files = { "projects/lifecycle.csv": TEMPLATE, "lifecycle.csv": TEMPLATE.replace("Live", "Shipped") };
  const near = hostWith({ files: { ...files } });
  assert.deepEqual(await lifecycles.writeBeside(ABOUT, { owner: "Ada" }, near.host), { wrote: SHEET });
  assert.match(near.files[SHEET], /brief,Write the brief,Ada,active/);
  assert.match(near.files[SHEET], /live,Live,Ada,waiting/);
  const held = hostWith({ files: { ...files }, audience: { mayCopy: (path) => path === "lifecycle.csv" } });
  assert.deepEqual(await lifecycles.writeBeside(ABOUT, {}, held.host), { wrote: SHEET });
  assert.match(held.files[SHEET], /Shipped/);
  assert.ok(!held.read.includes("projects/lifecycle.csv"));
});

test("a copy that would not be seen as the note is, is not made, and no template is read for it", async () => {
  const { host, files, read, said } = hostWith({ files: { "projects/lifecycle.csv": TEMPLATE } });
  host.audience = () => null;
  assert.deepEqual(await lifecycles.writeBeside(ABOUT, {}, host), { skipped: "visibility", path: SHEET });
  assert.equal(files[SHEET], undefined);
  assert.deepEqual(read, [SHEET]);
  assert.deepEqual(said, [["lifecycle_skipped", "visibility"]]);
});

test("a sheet already there stays, one made meanwhile wins, a sealed template is passed over, and a failure is only skipped", async () => {
  const files = () => ({ "projects/lifecycle.csv": TEMPLATE });
  assert.equal((await lifecycles.writeBeside(ABOUT, {}, hostWith({ files: { ...files(), [SHEET]: "mine" } }).host)).skipped, "exists");
  assert.equal((await lifecycles.writeBeside(ABOUT, {}, hostWith({ files: files(), audience: { create: async () => false } }).host)).skipped, "exists");
  // It reads as a template too, so only the seal keeps it out.
  const sealed = `sealed,${TEMPLATE}`;
  assert.notEqual(lifecycleCopy(sealed), null);
  assert.equal((await lifecycles.writeBeside(ABOUT, {}, hostWith({ files: { "projects/lifecycle.csv": sealed } }).host)).skipped, "no_template");
  const away = hostWith({ get: async () => { throw new Error("away"); } });
  assert.equal((await lifecycles.writeBeside(ABOUT, {}, away.host)).skipped, "error");
});

test("a pass counts what it saw, stops at its limit on that project, and never takes a failed look for a missing sheet", async () => {
  const projects = ["a", "b", "c"].map((name) => ({ path: `projects/${name}/about.md` }));
  const files = { "projects/a/lifecycle.csv": "mine", "projects/b/about.md": NOTE, "projects/c/about.md": NOTE };
  const fill = (host, over = {}) => lifecycles.fill({ projects, start: 0, dryRun: false, maxChecks: 100, maxWrites: 32, ...over }, host);
  const given = [];
  const { host } = hostWith({ files, writeBeside: async (path, names) => (given.push([path, names.owner]), { wrote: path }) });
  assert.deepEqual(await fill(host), { at: 3, result: { total: 3, had: 1, written: 2, skipped: 0, left: 0 } });
  assert.deepEqual(given, [["projects/b/about.md", "Ada"], ["projects/c/about.md", "Ada"]]);
  assert.deepEqual(await fill({ ...host, writeBeside: async () => ({ skipped: "budget" }) }), { at: 1, result: { total: 1, had: 1, written: 0, skipped: 0, left: 0 } });
  assert.deepEqual(await fill({ ...host, writeBeside: () => assert.fail("written") }, { dryRun: true }), { at: 3, result: { total: 3, had: 1, written: 0, skipped: 0, left: 2 } });
  assert.deepEqual(await fill(hostWith({ get: async () => { throw new Error("away"); } }).host, { dryRun: true }), { failed: true });
});

test("only the save that gave the id makes a new project, and fills its blank owner", async () => {
  const host = { writerName: async () => "Bo" };
  const bare = "---\nid: SUPA-1\n---\n# Menu\n";
  const made = await lifecycles.newFields({ path: ABOUT, before: null, asked: "# Menu\n", content: bare }, host);
  assert.equal(made.newProject, true);
  assert.equal(noteProperties(made.content).owner, "Bo");
  assert.deepEqual(await lifecycles.newFields({ path: ABOUT, before: bare, asked: bare, content: bare }, host), { content: bare, newProject: false });
  assert.deepEqual(await lifecycles.newFields({ path: ABOUT, before: null, asked: bare, content: bare }, host), { content: bare, newProject: false });
  assert.equal((await lifecycles.newFields({ path: ABOUT, before: "sealed", asked: "# Menu\n", content: bare }, host)).newProject, false);
});

test("a chat home's note gets no copy, and the missing fields are still named", async () => {
  const host = { roots: async () => ["projects"], writeBeside: () => assert.fail("copied") };
  const lines = await lifecycles.newLines({ path: ABOUT, content: NOTE, sealed: true }, host);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /no priority \(P0 to P4\) and builder yet/);
});

test("projects that leave fields out are named, sealed notes never", () => {
  const properties = { owner: "Ada", priority: "P1", builder: "Bo" };
  assert.deepEqual(projectsLeavingOut([
    { path: "a", properties }, { path: "b", properties: { ...properties, builder: "" } }, { path: "c", sealed: true, properties: {} },
  ]), [{ path: "b", missing: ["builder"] }]);
});
