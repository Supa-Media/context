// Clearing the "on" a job recorded for Projects, and what counts as using it (SUPA-542;
// docs/decisions/app-and-console/app-removal.md). Through a real workspace object and a files bucket. Fake values only.
import test from "node:test";
import assert from "node:assert/strict";

import { workspaceClient } from "../src/workspaceStore/api.js";
import { clearAppOn } from "../src/apps/clearOn.js";
import { objectFacts } from "../src/apps/objectFacts.js";
import { ENABLEMENT_KEY, EnablementConflict, readEnablement, setPluginEnabled, undecide } from "../src/plugins/enablement.js";
import { appsOff } from "../src/workspaceStore/appsOff.js";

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
const TOOLS = "context-projects";
const SHEET = "id,step,type,owner,state\nbrief,Brief,doc,ada,active\n";

/** The bucket's settings and the object's asks on one store, as the control plane gives the job. */
function clearing(w, answers = null) {
  const client = workspaceClient(w.env, "pAlice");
  const reader = { scope: "private", groups: [], audience: "member" };
  const ask = (request) => client.facts({ ...request, ...reader });
  const store = { ...w.settings, objectFacts: answers ?? ask };
  return {
    clear: (dryRun = false) => clearAppOn(store, "projects", { dryRun }),
    uses: async () => (await ask({ ask: "appUsed", app: "projects" })).uses,
    file: async () => (await w.settings.get(ENABLEMENT_KEY))?.text() ?? null,
    decisions: async () => (await readEnablement(w.settings)).decisions,
    /** As the job left it: "on" in the file, and the object told of an app on all along. */
    record: async () => { await w.turn(true); await ask({ ask: "appsOff", off: [], on: ["projects"] }); },
    /** As the console does it: the file, then the object. */
    choose: async (on) => { await w.turn(on); await ask({ ask: "appsOff", off: on ? [] : ["projects"], on: on ? ["projects"] : [] }); },
    kept: () => w.store.sql.exec("SELECT is_off, at FROM ws_app_switches WHERE app = 'projects'").toArray().map((row) => ({ ...row })),
  };
}

test("a recorded on is cleared, once, with what came with it; every other choice stays", { skip }, () =>
  inSwitched({}, async (w) => {
    const { clear, record, file, decisions, kept } = clearing(w);
    await setPluginEnabled(w.settings, "context-forms", false);
    const before = await file();
    await record();
    const recorded = await file();
    assert.notEqual(recorded, before);
    assert.deepEqual(await clear(true), { outcome: "recorded", uses: [], told: false });
    assert.equal(await file(), recorded);
    assert.deepEqual(await clear(), { outcome: "recorded", uses: [], told: true });
    assert.equal(await file(), before);
    assert.deepEqual(await decisions(), { enabled: [], disabled: ["context-forms"] });
    assert.deepEqual(kept(), [{ is_off: 0, at: 0 }]);
    assert.deepEqual(await clear(), { outcome: "undecided", uses: [], told: true });
    assert.equal(await file(), before);
  }));

test("a person's own choice stands: off, and on again after off", { skip }, () =>
  inSwitched({}, async (w) => {
    const { clear, record, choose, file, kept } = clearing(w);
    await record();
    await choose(false);
    let chosen = await file();
    assert.equal((await clear()).outcome, "turnedOff");
    assert.equal(await file(), chosen);
    await choose(true);
    chosen = await file();
    const [{ at }] = kept();
    assert.ok(at > 0);
    assert.equal((await clear()).outcome, "turnedOn");
    assert.equal(await file(), chosen);
    assert.deepEqual(kept(), [{ is_off: 0, at }]);
  }));

test("a choice about the app's tools stays when the app's own is cleared", { skip }, () =>
  inSwitched({}, async (w) => {
    const { clear, record, decisions } = clearing(w);
    await record();
    await w.turn(false, TOOLS);
    await clear();
    assert.deepEqual(await decisions(), { enabled: [], disabled: [TOOLS] });
  }));

test("a person turning it off while this runs keeps their choice", { skip }, () =>
  inSwitched({}, async (w) => {
    await clearing(w).record();
    const racing = clearing(w, async (request) => {
      if (request.ask === "appsOff" && request.on === undefined) { await w.turn(false); return { served: true, turnedOn: [] }; }
      return { served: true };
    });
    await assert.rejects(racing.clear(), EnablementConflict);
    assert.deepEqual((await racing.decisions()).disabled, [APP]);
  }));

test("once the app starts off, an on is taken for a person's and stays", { skip }, () =>
  inSwitched({}, async (w) => {
    const { record, file } = clearing(w);
    await record();
    const recorded = await file();
    const store = { ...w.settings, objectFacts: async () => ({ served: true, turnedOn: [], uses: [] }) };
    assert.equal((await clearAppOn(store, "projects", { dryRun: false, offAtFirst: () => true })).outcome, "turnedOn");
    assert.equal(await file(), recorded);
  }));

test("taking one app back keeps another app's saved versions, and an off keeps its own", async () => {
  const saved = { projects: { release: "0.2.0" }, orbit: { release: "1.0.0" } };
  let written = null;
  const store = { put: async (_key, text) => (written = JSON.parse(text)) };
  await undecide(store, APP, { error: null, decisions: { enabled: [APP], disabled: [], apps: saved } });
  assert.deepEqual(written.apps, { orbit: saved.orbit });
  written = null;
  await undecide(store, APP, { error: null, decisions: { enabled: [], disabled: [APP], apps: saved } });
  assert.equal(written, null);
});

test("settings that can't be read, and an object that can't answer, clear nothing", { skip }, () =>
  inSwitched({}, async (w) => {
    await clearing(w).record();
    const recorded = await clearing(w).file();
    for (const silent of [async () => ({ served: false }), async () => { throw new Error("unreachable"); }]) {
      assert.deepEqual(await clearing(w, silent).clear(), { outcome: "unanswered", uses: null, told: false });
      assert.equal(await clearing(w).file(), recorded);
    }
    await w.raw("{ not json");
    assert.deepEqual(await clearing(w).clear(), { outcome: "unreadable", uses: [], told: false });
    assert.equal(await clearing(w).file(), "{ not json");
  }));

test("a folder with projects in it, and the numbers they were given, are not use of the app", { skip }, () =>
  inSwitched({ "projects/orbit/about.md": "---\nstatus: active\n---\n# Orbit\n", "projects/lifecycle.csv": SHEET, "areas/x/lifecycle.csv": SHEET, "archive/projects/old/lifecycle.csv": SHEET }, async (w) => {
    await workspaceClient(w.env, "pAlice").facts({ ask: "projectIdNext", label: "alice", scope: "private", groups: [], audience: "member" });
    assert.deepEqual(await clearing(w).uses(), []);
  }));

test("a project's lifecycle sheet, a step asked for and an alert sent are use, and looking writes nothing", { skip }, () =>
  inSwitched({ "projects/orbit/about.md": "# Orbit\n", "projects/orbit/lifecycle.csv": SHEET }, async (w) => {
    const { uses } = clearing(w);
    assert.deepEqual(await uses(), ["lifecycle"]);
    const asked = (noteId) => w.store.sql.exec("INSERT INTO ws_step_requests (note_id, thread, person, topic, expects) VALUES (?, 't1', 'ada', 'brief', 'yes')", noteId);
    // A step of a sheet that is gone waits on nobody.
    asked("no-such-sheet");
    assert.deepEqual(await uses(), ["lifecycle"]);
    asked(w.store.sql.exec("SELECT note_id FROM ws_rows WHERE path = 'projects/orbit/lifecycle.csv'").toArray()[0].note_id);
    assert.deepEqual(await uses(), ["lifecycle", "steps"]);
    w.store.sql.exec("INSERT INTO ws_project_stalls (path, due) VALUES ('projects/orbit/about.md', 1)");
    assert.deepEqual(await uses(), ["lifecycle", "steps"]);
    w.store.sql.exec("UPDATE ws_project_stalls SET alerted_at = 2");
    // Nobody could be told.
    assert.deepEqual(await uses(), ["lifecycle", "steps"]);
    w.store.sql.exec("UPDATE ws_project_stalls SET owner_bot = 'orbit-bot'");
    assert.deepEqual(await uses(), ["lifecycle", "steps", "alerts"]);
  }));

test("the object says who turned an app back on without writing, and an app that names no use is not served", { skip }, async () => {
  const { served } = objectFacts([{ id: "quiet", asks: [], start: () => ({ serve: () => ({}) }) }, { id: "busy", asks: [], start: () => ({ serve: () => ({ used: () => ["lists"] }) }) }]).start({}).serve(null);
  assert.deepEqual(["quiet", "other", "busy"].map((app) => served.appUsed({ app })), [{ served: false }, { served: false }, { served: true, uses: ["lists"] }]);
  await assert.rejects(clearAppOn({}, "other"), /unknown app/);
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  const sql = { exec: (text, ...values) => { const rows = db.prepare(text).all(...values); return { toArray: () => rows }; } };
  const apps = appsOff(sql, { now: () => 7, offAtFirst: () => false });
  apps.told(["one", "two"], ["three"]);
  apps.told(["two"], ["one", "three"]);
  assert.deepEqual(apps.turnedOn(), ["one"]);
});
