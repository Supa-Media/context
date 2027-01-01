// Areas as an app with a switch (SUPA-553; docs/decisions/app-and-console/areas-apart.md): off where nobody chose, and off, no
// bot is told of an area, none can be set, and no note changes. What it does to an area's routines is in
// `areaRoutines.test.mjs`. Through the Worker and a real workspace object. Fake values only.
//
// Sabotage, confirmed: `appPartHere` answering without reading the switch → "turned off" fails; `store.areaRoutines` not
// told in `tellAppsOff` → its alarm check does.
import assert from "node:assert/strict";
import { test } from "node:test";

import { bundledApps } from "../src/apps/catalog.js";
import { runAppRead } from "../src/apps/run.js";
import { appRead } from "../src/apps/tools.js";
import { APP_ACTION_PATH } from "../src/http/appActionRoute.js";
import { CONTEXT_PLUGINS } from "../src/plugins/catalog.js";
import { appsOff } from "../src/workspaceStore/appsOff.js";
import { inSwitched } from "./projectsSwitchedWorld.mjs";

const APP = "context-app-areas";
const ABOUT = "areas/finance/about.md";
const ROUTINE = "areas/finance/routines/daily/close.md";
const ASK = { workspaceId: "pAlice", app: "areas", action: "stopping", args: {} };
const NOTES = {
  [ABOUT]: "---\nowner: Ledger\n---\n# Finance\n",
  [ROUTINE]: "---\nat: 9:00 am\n---\nClose the books.\n",
  "bots/ledger/about.md": "---\nholder: Ledger\nbot: grok\nbelongs_to: \"@alice\"\n---\n# Ledger\n",
};

test("Areas has a switch of its own, off until somebody turns it on, and holds no tool of Context's", () => {
  const [row, ...others] = CONTEXT_PLUGINS.filter(({ id }) => /areas/.test(id));
  assert.deepEqual([row.id, row.context.defaultEnabled, row.context.tools, others], [APP, false, [], []]);
});

test("turned off, nobody holds an area and none can be set; on again, everything is as it was", () =>
  inSwitched(NOTES, async (w) => {
    const area = () => w.tool("orient", { area: "areas/finance" });
    // The answer says when it was read, to the minute, and a minute can pass while this runs.
    const undated = (text) => text.replace(/as of [\dT:-]+Z/g, "as of now");
    const set = (args) => w.tool("manage", { action: "area", args: { area: "areas/finance", ...args } });
    const waiting = () => w.store.sql.exec("SELECT COUNT(*) AS n FROM ws_area_routines WHERE next_at IS NOT NULL").toArray()[0].n;
    // The console tells the object as the switch is pressed; a gateway that reads the switches for its tools does too.
    const told = async () => (await w.tool("orient", { about: "tools" }), await w.settled());
    w.store.areaRoutines.run();
    assert.equal(waiting(), 1);
    assert.match((await w.tool("fetch", { id: ROUTINE })).text, /# Run brief/);
    const before = undated((await area()).text);
    assert.match(before, /Owner: Ledger/);
    const words = () => Promise.all([ABOUT, "bots/ledger/about.md"].map((path) => w.read(path)));
    const written = await words();

    await w.turn(false, APP);
    assert.match((await area()).text, /Areas is off here/);
    assert.match((await w.tool("orient", { for: "Ledger" })).text, /nobody holds an area/);
    assert.doesNotMatch((await w.tool("orient", { about: "roster" })).text, /areas\/finance/);
    const refused = await set({ owner: "@alice" });
    assert.equal(refused.isError, true);
    assert.match(refused.text, /Areas is off here/);
    assert.doesNotMatch((await w.tool("fetch", { id: ROUTINE })).text, /# Run brief/);
    await told();
    assert.equal(appsOff(w.store.sql).isOn("areas"), false, "the object is told");
    assert.ok(w.store.areaRoutines.wake() <= Date.now(), "and looks at its routines again at once");
    w.store.areaRoutines.run();
    assert.equal(waiting(), 0);
    assert.deepEqual(await words(), written);

    await w.turn(true, APP);
    await told();
    w.store.areaRoutines.run();
    assert.equal(waiting(), 1);
    assert.equal(undated((await area()).text), before);
    assert.deepEqual(await words(), written);
  }));

test("where nobody has chosen, Areas is off and no routine is sent; somebody turning it on starts them", () =>
  inSwitched(NOTES, async (w) => {
    const waiting = () => w.store.sql.exec("SELECT COUNT(*) AS n FROM ws_area_routines WHERE next_at IS NOT NULL").toArray()[0].n;
    w.store.areaRoutines.run();
    assert.equal(waiting(), 0);
    assert.match((await w.tool("orient", { area: "areas/finance" })).text, /Areas is off here/);
    await w.turn(true, APP);
    await w.tool("orient", { about: "tools" });
    await w.settled();
    w.store.areaRoutines.run();
    assert.equal(waiting(), 1);
  }, { undecided: true }));

test("the Apps page and orient's health say how many routines stop, until Areas is off", () =>
  inSwitched(NOTES, async (w) => {
    const screen = async () => {
      const response = await w.post(APP_ACTION_PATH, ASK, w.token);
      return [response.status, await response.json()];
    };
    const { tool, args } = bundledApps.find(({ manifest }) => manifest.id === "areas").manifest.actions.find(({ id }) => id === "stopping").agent;
    const health = async () => (await w.tool(tool, args)).text;
    w.store.areaRoutines.run();
    assert.deepEqual(await screen(), [200, { known: true, routines: 1 }]);
    assert.match(await health(), /1 routine runs for areas here\. Turning Areas off stops it\./);
    await w.turn(false, APP);
    assert.deepEqual(await screen(), [403, { error: "app_off" }]);
  }));

test("a count the object can't give is unknown, never none", async () => {
  const count = (answer) => runAppRead(appRead("areas", "stopping"), { store: { objectBots: { state: async () => answer } }, args: {} });
  assert.deepEqual(await count({ stops: {} }), { known: true, routines: 0 });
  for (const answer of [null, { routines: [] }]) assert.deepEqual(await count(answer), { known: false });
});
