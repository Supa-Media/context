// The whole life of a Projects install through the Worker (SUPA-542; docs/decisions/app-and-console/app-removal.md): used,
// turned off, the projects created, edited, copied, moved and deleted meanwhile, and turned on again. From a workspace
// that never saved a record and from every record a release saved, the oldest skipping the most versions. Fake values only.
//
// Sabotage: `settleRepeat` answering null → "the whole life" fails on the copy's id; its `before.length !== 1` made `< 1` →
// "a number two old notes hold" fails; `off.last` left out of it → "a number typed
// into an old note" fails; the trash counted → "a trashed copy" fails.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { workspaceClient } from "../src/workspaceStore/api.js";
import { INDEX_PATH } from "../src/apps/indexes.js";
import { bundledApps } from "../src/apps/catalog.js";
import { installationRecord } from "../src/apps/installations.js";
import { appStates } from "../src/apps/tellOff.js";
import { ENABLEMENT_KEY, readEnablement } from "../src/plugins/enablement.js";

import { projectsOnFile } from "./helpers/projectsOn.mjs";

let inSwitched = null;
let pushAccess = null;
let skip = false;
try {
  await import("node:sqlite");
  ({ inSwitched, pushAccess } = await import("./projectsSwitchedWorld.mjs"));
} catch (error) {
  if (error?.code !== "ERR_UNKNOWN_BUILTIN_MODULE") throw error;
  skip = "node:sqlite is not in this Node";
}

const RELEASED = JSON.parse(readFileSync(new URL("../../../scripts/sdk-app-releases.json", import.meta.url), "utf8")).projects;
const CURRENT = installationRecord(bundledApps.find(({ manifest }) => manifest.id === "projects").manifest);
const TEMPLATE = "id,step,type,owner,done when\nbrief,Write the brief,blocking,project owner,the brief exists\n";
const HOUR = 3_600_000;
const about = (slug) => `projects/${slug}/about.md`;
const project = (title, lines = "status: to do", more = "") => `---\n${lines}\n---\n# ${title}\n\nWords.\n${more}`;
const idIn = (text) => /^id: (\S+)$/m.exec(text)?.[1] ?? null;
const etagIn = (text) => /^etag: (\S+)/m.exec(text)[1];
/** A Timeline whose one step falls due at `at`. */
const timeline = (at) => `\n## Timeline\n\`\`\`csv\nstep,owner,due\nBuild,Forge,${new Date(at).toISOString()}\n\`\`\`\n`;

/** What a person and an assistant do to an install: the console's switch, the List's own reading, and a file operation. */
function hands(w) {
  const client = workspaceClient(w.env, "pAlice");
  const post = async (path, body) => {
    const response = await w.post(path, body, w.token);
    const answer = await response.json();
    await w.settled();
    return { status: response.status, answer };
  };
  return {
    client,
    post,
    /** The switch, and the workspace's object told of it as the console tells it. */
    async turn(on) {
      await w.turn(on);
      const states = appStates([{ id: "context-app-projects", enabled: on }]);
      assert.equal((await client.facts({ ask: "appsOff", ...states, scope: "private", groups: [], audience: "member" })).served, true);
    },
    list: () => post(INDEX_PATH, { app: "projects", index: "workspace", version: 1 }),
    async does(path, body) {
      const { status, answer } = await post(path, body);
      assert.equal(status, 200, `${path} ${JSON.stringify(answer)}`);
    },
    async edit(path, content) {
      await w.write({ path, content, expected_etag: etagIn(await w.read(path)) });
    },
    number: async (args = {}) => {
      const answer = await w.tool("manage", { action: "project_ids", args }, w.ownerToken);
      await w.settled();
      return answer;
    },
    stalled: (at) => (w.store.apps.of("projects").app.projectStalls.run(at), w.store.apps.of("projects").app.projectStalls.stalls().map((each) => each.path)),
  };
}

test("0.1.0 is the oldest record a release saved, and every later one is tried below as it is added", () => {
  assert.equal(RELEASED[0].version, "0.1.0");
});

for (const [name, record] of [["a new install", null], ...RELEASED.map((each) => [`the record ${each.version} saved`, each])]) {
  test(`the whole life of an install, from ${name}`, { skip }, () =>
    inSwitched({ "projects/lifecycle.csv": TEMPLATE, "areas/plain.md": "# Plain\n", [about("held")]: project("Held back", "id: ALICE-9\nstatus: to do") }, async (w) => {
      const { client, post, turn, list, does, edit, number, stalled } = hands(w);
      await pushAccess(w, { areas: "team", projects: "team", "projects/held": "private" });
      const settings = { version: 1, enabled: record === null ? [] : ["context-app-projects"], disabled: ["context-meetings"], ...(record === null ? {} : { apps: { projects: record } }) };
      await w.raw(JSON.stringify(settings));
      if (record === null) {
        // Nobody has chosen, so it is off until the owner turns it on.
        assert.deepEqual((await list()).answer, { error: "app_disabled" });
        await turn(true);
      }

      // Used.
      for (const slug of ["orbit", "comet", "moved", "gone"]) await w.write({ path: about(slug), content: project(slug) });
      const opened = await w.tool("write", { action: "open_project", args: { slug: "opened", title: "Opened", priority: "P2", builder: "Forge" } });
      assert.equal(opened.isError, false, opened.text);
      await w.settled();
      const given = {};
      for (const slug of ["orbit", "comet", "moved", "gone", "opened"]) given[slug] = idIn(await w.read(about(slug)));
      assert.deepEqual(Object.values(given).sort(), ["ALICE-1", "ALICE-2", "ALICE-3", "ALICE-4", "ALICE-5"]);
      assert.equal((await list()).answer.notes.length, 5);
      const permissions = async () => {
        const { folders, notes } = (await client.rules.get()).rules;
        assert.equal((await w.tool("fetch", { id: about("held") })).isError, true, "the held back project is still the owner's alone");
        return { folders, notes };
      };
      const rules = await permissions();
      const untouched = [about("comet"), about("opened"), "projects/comet/lifecycle.csv", "projects/opened/lifecycle.csv", "areas/plain.md"];
      // Copying a note starts its editing history, which its version then names; its words stand.
      const words = () => Promise.all(untouched.map(async (path) => (await w.read(path)).replace(/^(etag|document_id): .*\n/gm, "")));
      const before = await words();
      const counter = () => w.store.sql.exec("SELECT v FROM ws_project_ids WHERE k = 'last'").toArray()[0]?.v;
      assert.equal(counter(), 5);

      // Off, and everything a person can still do to a project.
      await turn(false);
      assert.deepEqual(await words(), before, "turning it off writes nothing");
      assert.deepEqual((await list()).answer, { error: "app_disabled" });
      assert.equal((await w.tool("write", { action: "open_project", args: { slug: "refused", title: "Refused", priority: "P2", builder: "Forge" } })).isError, true);
      assert.equal((await number()).isError, true);
      const fell = Date.now() + HOUR;
      await w.write({ path: about("made"), content: project("Made while off", "status: in progress\nowner: Forge", timeline(fell)) });
      await edit(about("orbit"), project("orbit, edited while off"));
      await does("/files/copy", { from: about("comet"), to: about("comet-copy") });
      await does("/files/move", { from: about("moved"), to: "projects/elsewhere/about.md" });
      await does("/files/trash", { path: about("gone") });
      assert.deepEqual(stalled(fell + 1), []);

      // On again.
      await turn(true);
      const saved = (await readEnablement(w.settings)).decisions;
      assert.deepEqual(saved.apps.projects, CURRENT);
      assert.ok(saved.disabled.includes("context-meetings") && !saved.disabled.includes("context-app-projects"));
      assert.deepEqual(await words(), before, "turning it on writes nothing");
      assert.equal(counter(), 5, "the last number given out is kept");
      assert.deepEqual(await permissions(), rules);

      // The owner's pass numbers what was made, and tells the copy from the project it was copied from.
      const looked = await number({ dry_run: true });
      assert.match(looked.text, new RegExp(`${given.comet} by projects/comet(-copy)?/about\\.md and projects/comet(-copy)?/about\\.md`));
      const copied = await w.read(about("comet-copy"));
      assert.equal(idIn(copied), given.comet, "a dry run writes nothing");
      const passed = await number();
      assert.equal(passed.isError, false, passed.text);
      const now = { orbit: idIn(await w.read(about("orbit"))), comet: idIn(await w.read(about("comet"))), moved: idIn(await w.read("projects/elsewhere/about.md")), opened: idIn(await w.read(about("opened"))) };
      assert.deepEqual(now, { orbit: given.orbit, comet: given.comet, moved: given.moved, opened: given.opened });
      const copy = await w.read(about("comet-copy"));
      assert.match(passed.text, new RegExp(`projects/comet-copy/about\\.md was ${given.comet}, now ${idIn(copy)}`));
      assert.deepEqual(await words(), before, "the projects that were there keep every word");
      const said = (text) => text.replace(/^(etag|modified|updated|id|document_id): .*\n/gm, "");
      assert.equal(said(copy), said(copied), "the copy changes its id and nothing else");
      assert.match(await w.read(about("orbit")), /# orbit, edited while off/);
      assert.match(await w.read(about("made")), /# Made while off/);

      // Every number once, none of them the deleted project's, and the List shows the notes that are there.
      const { notes, complete } = (await list()).answer;
      assert.equal(complete, true);
      assert.deepEqual(notes.map((note) => note.path).sort(), [about("comet-copy"), about("comet"), "projects/elsewhere/about.md", about("made"), about("opened"), about("orbit")].sort());
      const ids = await Promise.all(notes.map(async (note) => idIn(await w.read(note.path))));
      assert.equal(new Set(ids).size, notes.length);
      assert.ok(!ids.includes(given.gone) && !ids.includes(null));
      const again = await number();
      assert.match(again.text, /^Numbered 0 projects; 7 already had an id, 0 skipped, of 7\. Every project has an id now\.$/);
      await does("/files/restore", { from: `${(await post("/files/trash", { path: about("orbit") })).answer.to}`, to: about("orbit") });
      assert.equal(idIn(await w.read(about("orbit"))), given.orbit);

      // Alerts: a step due once it is on again is told, and projects open again.
      assert.ok(stalled(fell + 1).includes(about("made")));
      assert.equal((await w.tool("write", { action: "open_project", args: { slug: "later", title: "Later", priority: "P2", builder: "Forge" } })).isError, false);
      await w.settled();
      assert.equal(idIn(await w.read(about("later"))), "ALICE-12", "the next number, neither one that is held nor the deleted project's");
    }, { undecided: record === null }));
}

test("a number two old notes hold is named to the owner, and neither note changes", { skip }, () =>
  inSwitched({}, async (w) => {
    const { turn, number } = hands(w);
    const OLD = "areas/old.md";
    await w.write({ path: OLD, content: project("Old") });
    await w.write({ path: about("real"), content: project("Real") });
    assert.equal(idIn(await w.read(about("real"))), "ALICE-1");
    await turn(false);
    // Typed by hand into a note older than the project it names: the older one is not the real one here.
    const old = await w.read(OLD);
    await w.write({ path: OLD, content: project("Old", "id: ALICE-1\nstatus: to do"), expected_etag: etagIn(old) });
    await turn(true);
    const before = await Promise.all([OLD, about("real")].map((path) => w.read(path)));
    const { text } = await number();
    assert.match(text, /1 id held by more than one project, left as they are/);
    for (const path of [OLD, about("real")]) assert.ok(text.includes(path), text);
    assert.deepEqual(await Promise.all([OLD, about("real")].map((path) => w.read(path))), before);
    // What it tells the owner to do works.
    await w.typed(OLD, project("Old"));
    await w.settled();
    assert.match((await number()).text, /Every project has an id now\.$/);
    assert.equal(idIn(await w.read(OLD)), null);
    assert.equal(idIn(await w.read(about("real"))), "ALICE-1");
  }));

test("a number typed into an old note after Projects was off never takes it from the project it was given to", { skip }, async () => {
  for (const made of ["while it was off", "after"]) {
    await inSwitched({}, async (w) => {
      const { turn, number } = hands(w);
      const OLD = "areas/old.md";
      await w.write({ path: OLD, content: project("Old") });
      await turn(false);
      if (made === "while it was off") await w.write({ path: about("real"), content: project("Real") });
      await turn(true);
      if (made === "after") await w.write({ path: about("real"), content: project("Real") });
      await number();
      assert.equal(idIn(await w.read(about("real"))), "ALICE-1", made);
      await w.typed(OLD, project("Old", "id: ALICE-1\nstatus: to do"));
      await w.settled();
      const { text } = await number();
      assert.match(text, /1 id held by more than one project, left as they are/, made);
      assert.equal(idIn(await w.read(about("real"))), "ALICE-1", made);
    });
  }
});

test("a trashed copy is not a second project, and a copy outside the projects folders is named and never changed", { skip }, () =>
  inSwitched({}, async (w) => {
    const { turn, does, number } = hands(w);
    await w.write({ path: about("orbit"), content: project("Orbit") });
    await turn(false);
    await does("/files/copy", { from: about("orbit"), to: about("binned") });
    await does("/files/trash", { path: about("binned") });
    await turn(true);
    assert.match((await number()).text, /Every project has an id now\.$/);
    // Nor is one of the hidden copies kept from an old move.
    const { path, ...row } = w.store.rows.byPath(about("orbit"));
    w.store.rows.put([{ ...row, id: "f-old", noteId: "0199a000-0000-7000-8000-00000000ffff", storageKey: "notes/0199a000-0000-7000-8000-00000000ffff.md", path: ".context/old-copies/1/orbit.md", at: 3 }]);
    await w.store.objects.put("notes/0199a000-0000-7000-8000-00000000ffff.md", project("Orbit", "id: ALICE-1"));
    await turn(false);
    await does("/files/copy", { from: about("orbit"), to: "areas/orbit-copy.md" });
    await turn(true);
    assert.match((await number({ dry_run: true })).text, /A full run also looks at project ids held outside the projects folders\.$/);
    assert.match((await number()).text, /left as they are.*: ALICE-1 by areas\/orbit-copy\.md and projects\/orbit\/about\.md\./);
    for (const path of [about("orbit"), "areas/orbit-copy.md"]) assert.equal(idIn(await w.read(path)), "ALICE-1");
    // Certain to be the copy, with nothing in the trash, and still not this pass's to change: it only writes to projects.
    await w.write({ path: about("comet"), content: project("Comet") });
    await turn(false);
    await does("/files/copy", { from: about("comet"), to: "areas/comet-copy.md" });
    await turn(true);
    assert.match((await number()).text, /ALICE-2 by projects\/comet\/about\.md and areas\/comet-copy\.md/);
    assert.equal(idIn(await w.read("areas/comet-copy.md")), "ALICE-2");
  }));

test("a project trashed and written again never loses its number to an older copy", { skip }, () =>
  inSwitched({}, async (w) => {
    const { turn, does, number } = hands(w);
    await w.write({ path: about("real"), content: project("Real") });
    // Copied the time before last that Projects was off: with it on, a copy gets a number of its own.
    await turn(false);
    await does("/files/copy", { from: about("real"), to: about("oldcopy") });
    await turn(true);
    await turn(false);
    await does("/files/trash", { path: about("real") });
    await w.write({ path: about("real"), content: project("Real", "id: ALICE-1\nstatus: to do") });
    await turn(true);
    const { text } = await number();
    assert.match(text, /1 id held by more than one project, left as they are/);
    assert.ok(!text.includes("trash"), text);
    for (const slug of ["real", "oldcopy"]) assert.equal(idIn(await w.read(about(slug))), "ALICE-1", slug);
  }));

test("a switch file somebody broke, and a record from a newer release, lose nothing", { skip }, () =>
  inSwitched({}, async (w) => {
    const { list } = hands(w);
    await w.write({ path: about("orbit"), content: project("Orbit") });
    const before = await w.read(about("orbit"));
    const newer = JSON.stringify({ version: 1, enabled: ["context-app-projects"], disabled: [], apps: { projects: { ...RELEASED.at(-1), version: "99.0.0", schemaVersion: 99 } } });
    for (const [file, error] of [["{ not json", "settings_unavailable"], [newer, "app_disabled"]]) {
      await w.raw(file);
      assert.equal((await list()).answer.error, error);
      assert.equal(await w.read(about("orbit")), before);
      assert.equal(new TextDecoder().decode(w.files.kept.get(`/bucket-alice/${ENABLEMENT_KEY}`).body), file, "the file is left for its owner");
    }
    await w.raw(projectsOnFile());
    assert.equal((await list()).answer.notes.length, 1);
  }));
