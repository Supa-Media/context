// The whole life of a Projects install through the Worker (SUPA-542; docs/decisions/app-and-console/app-removal.md): used,
// turned off, the projects created, edited, moved and deleted meanwhile, and turned on again. From a workspace
// that never saved a record and from every record a release saved, the oldest skipping the most versions. Fake values only.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { workspaceClient } from "../src/workspaceStore/api.js";
import { INDEX_PATH } from "../src/apps/indexes.js";
import { bundledApps } from "../src/apps/catalog.js";
import { installationRecord } from "../src/apps/installations.js";
import { offApps } from "../src/apps/tellOff.js";
import { ENABLEMENT_KEY, readEnablement } from "../src/plugins/enablement.js";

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
      const off = offApps([{ id: "context-app-projects", enabled: on }]);
      assert.equal((await client.facts({ ask: "appsOff", off, scope: "private", groups: [], audience: "member" })).served, true);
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
    stalled: (at) => (w.store.projectStalls.run(at), w.store.projectStalls.stalls().map((each) => each.path)),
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
      const settings = { version: 1, enabled: [], disabled: ["context-meetings"], ...(record === null ? {} : { apps: { projects: record } }) };
      await w.raw(JSON.stringify(settings));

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
      const words = () => Promise.all(untouched.map(async (path) => await w.read(path)));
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

      // The owner's pass numbers what was made.
      const passed = await number();
      assert.equal(passed.isError, false, passed.text);
      const now = { orbit: idIn(await w.read(about("orbit"))), comet: idIn(await w.read(about("comet"))), moved: idIn(await w.read("projects/elsewhere/about.md")), opened: idIn(await w.read(about("opened"))) };
      assert.deepEqual(now, { orbit: given.orbit, comet: given.comet, moved: given.moved, opened: given.opened });
      assert.deepEqual(await words(), before, "the projects that were there keep every word");
      assert.match(await w.read(about("orbit")), /# orbit, edited while off/);
      assert.match(await w.read(about("made")), /# Made while off/);

      // Every number once, none of them the deleted project's, and the List shows the notes that are there.
      const { notes, complete } = (await list()).answer;
      assert.equal(complete, true);
      assert.deepEqual(notes.map((note) => note.path).sort(), [about("comet"), "projects/elsewhere/about.md", about("made"), about("opened"), about("orbit")].sort());
      const ids = await Promise.all(notes.map(async (note) => idIn(await w.read(note.path))));
      assert.equal(new Set(ids).size, notes.length);
      assert.ok(!ids.includes(given.gone) && !ids.includes(null));
      const again = await number();
      assert.match(again.text, /^Numbered 0 projects; 6 already had an id, 0 skipped, of 6\. Every project has an id now\.$/);
      await does("/files/restore", { from: `${(await post("/files/trash", { path: about("orbit") })).answer.to}`, to: about("orbit") });
      assert.equal(idIn(await w.read(about("orbit"))), given.orbit);

      // Alerts: a step due once it is on again is told, and projects open again.
      assert.ok(stalled(fell + 1).includes(about("made")));
      assert.equal((await w.tool("write", { action: "open_project", args: { slug: "later", title: "Later", priority: "P2", builder: "Forge" } })).isError, false);
      await w.settled();
      assert.equal(idIn(await w.read(about("later"))), "ALICE-11", "the next number, neither one that is held nor the deleted project's");
    }));
}

test("a switch file somebody broke, and a record from a newer release, lose nothing", { skip }, () =>
  inSwitched({}, async (w) => {
    const { list } = hands(w);
    await w.write({ path: about("orbit"), content: project("Orbit") });
    const before = await w.read(about("orbit"));
    const newer = JSON.stringify({ version: 1, enabled: [], disabled: [], apps: { projects: { ...RELEASED.at(-1), version: "99.0.0", schemaVersion: 99 } } });
    for (const [file, error] of [["{ not json", "settings_unavailable"], [newer, "app_disabled"]]) {
      await w.raw(file);
      assert.equal((await list()).answer.error, error);
      assert.equal(await w.read(about("orbit")), before);
      assert.equal(new TextDecoder().decode(w.files.kept.get(`/bucket-alice/${ENABLEMENT_KEY}`).body), file, "the file is left for its owner");
    }
    await w.raw("");
    assert.equal((await list()).answer.notes.length, 1);
  }));
