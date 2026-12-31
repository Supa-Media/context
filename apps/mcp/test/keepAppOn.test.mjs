// Recording "on" for Projects where it is already used, before it starts off for everyone else (SUPA-542;
// docs/decisions/app-and-console/app-removal.md). Through a real workspace object and a files bucket. Fake values only.
import test from "node:test";
import assert from "node:assert/strict";

import { workspaceClient } from "../src/workspaceStore/api.js";
import { keepAppOn } from "../src/apps/keepOn.js";
import { objectFacts } from "../src/apps/objectFacts.js";
import { ENABLEMENT_KEY, readEnablement, setPluginEnabled } from "../src/plugins/enablement.js";

let inSwitched = null;
let skip = false;
try {
  await import("node:sqlite");
  ({ inSwitched } = await import("./projectsSwitchedWorld.mjs"));
} catch (error) {
  if (error?.code !== "ERR_UNKNOWN_BUILTIN_MODULE") throw error;
  skip = "node:sqlite is not in this Node";
}

const APP = "context-app-projects";

/** The bucket's settings and the object's asks on one store, as the control plane gives the job. */
function keeping(w, answers = null) {
  const client = workspaceClient(w.env, "pAlice");
  const reader = { scope: "private", groups: [], audience: "member" };
  const store = { ...w.settings, objectFacts: answers ?? ((request) => client.facts({ ...request, ...reader })) };
  return {
    store,
    keep: (dryRun = false) => keepAppOn(store, "projects", { dryRun }),
    file: async () => (await w.settings.get(ENABLEMENT_KEY))?.text() ?? null,
    kept: () => w.store.sql.exec("SELECT name FROM sqlite_master WHERE name = 'ws_app_switches'").toArray().length === 0
      ? [] : w.store.sql.exec("SELECT app, is_off, at FROM ws_app_switches").toArray().map((row) => ({ ...row })),
  };
}

const USED = {
  "a project's folder": { "projects/orbit/about.md": "# Orbit\n" },
  "the numbered folder": { "1-projects/orbit/overview.md": "# Orbit\n" },
  "an archived project": { "archive/projects/orbit/about.md": "# Orbit\n" },
  "a one note project": { "projects/orbit.md": "---\nstatus: to do\n---\n# Orbit\n" },
};
const UNUSED = {
  "no note at all": {},
  "ordinary notes": { "areas/plain.md": "# Plain\n", "projects.md": "# Projects\n" },
  "a projects folder with no project in it": { "projects/loose.md": "# Loose\n", "projects/index.md": "# Projects\n", "projects/_templates/about.md": "# T\n" },
};

for (const [name, notes] of Object.entries(USED)) {
  test(`used: ${name}. Counting writes nothing; recording is kept and told, and doing it again changes nothing`, { skip }, () =>
    inSwitched(notes, async (w) => {
      const { keep, file, kept } = keeping(w);
      assert.deepEqual(await keep(true), { outcome: "used", told: false });
      assert.equal(await file(), null);
      assert.deepEqual(kept(), []);
      assert.deepEqual(await keep(), { outcome: "used", told: true });
      assert.deepEqual((await readEnablement(w.settings)).decisions.enabled, [APP]);
      // On all along, so nothing that fell due already is passed over.
      assert.deepEqual(kept(), [{ app: "projects", is_off: 0, at: 0 }]);
      const before = await file();
      assert.deepEqual(await keep(), { outcome: "chosen", told: true });
      assert.equal(await file(), before);
    }));
}

for (const [name, notes] of Object.entries(UNUSED)) {
  test(`unused: ${name}. Nothing is recorded`, { skip }, () =>
    inSwitched(notes, async (w) => {
      const { keep, file, kept } = keeping(w);
      assert.deepEqual(await keep(), { outcome: "unused", told: false });
      assert.equal(await file(), null);
      assert.deepEqual(kept(), []);
    }));
}

test("a number handed out once is use, though no project is left", { skip }, () =>
  inSwitched({}, async (w) => {
    const { store, keep } = keeping(w);
    assert.equal((await keep(true)).outcome, "unused");
    await store.objectFacts({ ask: "projectIdNext", label: "alice" });
    assert.equal((await keep(true)).outcome, "used");
  }));

test("a note whose properties can't be told is taken for a project", { skip }, () =>
  inSwitched({}, async (w) => {
    const row = (n, path) => ({ id: `u${n}`, path, noteId: `0199b000-0000-7000-8000-00000000000${n}`, storageKey: `notes/0199b000-0000-7000-8000-00000000000${n}.md`, etag: "gone", uploaded: 1, size: 12, kind: "file", at: 3 });
    w.store.rows.put([row(1, "areas/unread.md")]);
    assert.equal((await keeping(w).keep(true)).outcome, "unused");
    w.store.rows.put([row(2, "projects/unread.md")]);
    assert.equal((await keeping(w).keep(true)).outcome, "used");
  }));

test("a choice already made stands, off or on, and so does one made while this ran", { skip }, () =>
  inSwitched({ "projects/orbit/about.md": "# Orbit\n" }, async (w) => {
    const { store, keep, kept } = keeping(w);
    await w.turn(false);
    assert.deepEqual(await keep(), { outcome: "chosen", told: true });
    assert.deepEqual((await readEnablement(w.settings)).decisions.disabled, [APP]);
    assert.equal(kept()[0].is_off, 1);
    // Turned off between the look at the file and the write.
    w.files.kept.delete(`/bucket-alice/${ENABLEMENT_KEY}`);
    const racing = { ...store, objectFacts: async (request) => (request.ask === "appUsed" && (await w.turn(false)), store.objectFacts(request)) };
    await keepAppOn(racing, "projects", { dryRun: false });
    assert.deepEqual((await readEnablement(w.settings)).decisions.disabled, [APP]);
    assert.deepEqual((await readEnablement(w.settings)).decisions.enabled, []);
  }));

test("settings that can't be read are left alone, and an object that can't answer never counts as no", { skip }, () =>
  inSwitched({}, async (w) => {
    await w.raw("{ not json");
    assert.deepEqual(await keeping(w).keep(), { outcome: "unreadable", told: false });
    assert.equal(await keeping(w).file(), "{ not json");
    w.files.kept.delete(`/bucket-alice/${ENABLEMENT_KEY}`);
    for (const silent of [async () => ({ served: false }), async () => { throw new Error("unreachable"); }]) {
      assert.equal((await keeping(w, silent).keep(true)).outcome, "unanswered");
    }
    assert.deepEqual(await keeping(w, async () => ({ served: false })).keep(), { outcome: "unanswered", told: false });
    assert.deepEqual((await readEnablement(w.settings)).decisions.enabled, [APP]);
  }));

test("only while undecided: the write itself looks again", { skip }, () =>
  inSwitched({}, async (w) => {
    await w.turn(false);
    await setPluginEnabled(w.settings, APP, true, { undecidedOnly: true });
    assert.deepEqual((await readEnablement(w.settings)).decisions.disabled, [APP]);
  }));

test("an app that says nothing of its use is not served, and neither is an unknown one", async () => {
  const { served } = objectFacts([{ id: "quiet", asks: [], start: () => ({ serve: () => ({}) }) }, { id: "busy", asks: [], start: () => ({ serve: () => ({ used: () => true }) }) }]).start({}).serve(null);
  assert.deepEqual(["quiet", "other", "busy"].map((app) => served.appUsed({ app })), [{ served: false }, { served: false }, { served: true, used: true }]);
  await assert.rejects(keepAppOn({}, "other"), /unknown app/);
});
