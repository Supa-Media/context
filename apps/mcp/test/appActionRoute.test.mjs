/**
 * `POST /files/app-action` (`src/http/appActionRoute.js`): a read an installed app declares for its own screens. The
 * Context app only, the session's own workspace only, reads only, and refused while the app is off. Projects' one read,
 * the open steps nobody receives (SUPA-201), has to say what `orient { about: "health" }` says to the same person.
 *
 * Sabotage record, each applied alone and confirmed to fail a case here: no client check; no workspace check; no switch;
 * no argument check; no admission; the object's `sees` dropped.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { APP_ACTION_PATH, handleAppAction } from "../src/http/appActionRoute.js";
import { APP_ROUTES } from "../src/http/appRoutes.js";
import { runAppRead } from "../src/apps/run.js";
import { objectFirstBots } from "../src/store/objectBots.js";
import { appRead, appTool, registerApps } from "../src/apps/tools.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { bundledApps } from "../src/apps/catalog.js";
import { ENABLEMENT_KEY, setPluginEnabled } from "../src/plugins/enablement.js";
import { projectsOnFile } from "./helpers/projectsOn.mjs";

let inSwitched = null;
let skip = false;
try {
  await import("node:sqlite");
  ({ inSwitched } = await import("./projectsSwitchedWorld.mjs"));
} catch (error) {
  if (error?.code !== "ERR_UNKNOWN_BUILTIN_MODULE") throw error;
  skip = "node:sqlite is not in this Node";
}

const SHEET = "projects/orbit/lifecycle.csv";
const OTHER = "projects/harbor/lifecycle.csv";
const ask = (over = {}) => ({ workspaceId: "ws-a", app: "projects", action: "unreached", args: { path: SHEET }, ...over });
const session = (over = {}) => ({ actorClientId: "context_console", workspaceId: "ws-a", role: "member", ...over });
const post = (body) => new Request(`https://mcp.example.com/@acme${APP_ACTION_PATH}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });

function world({ admitted = true } = {}) {
  let settings = projectsOnFile();
  const asked = [];
  const store = {
    capabilities: { conditionalWrite: true },
    get: async (key) => (key === ENABLEMENT_KEY && settings ? { etag: "s", text: async () => settings } : null),
    put: async (_key, text) => { settings = text; return { etag: "s" }; },
    objectReading: { home: "object", client: { facts: async (fields) => (asked.push(fields), { served: true, admitted }) } },
    objectBots: { lifecycleUnknown: async () => (asked.push("list"), [{ path: SHEET, step: "brief", stepName: "Brief", name: "Grace" }]) },
  };
  return { store, asked, send: (body, by = session()) => handleAppAction(post(body), store, by) };
}

test("the app reads one sheet's steps, admitted once under the app's name", async () => {
  const w = world();
  const response = await w.send(ask());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { known: true, steps: [{ step: "brief", name: "Grace" }] });
  assert.deepEqual(w.asked, [{ ask: "appAction", app: "projects", action: "unreached" }, "list"]);
  assert.equal(APP_ROUTES.get(APP_ACTION_PATH), handleAppAction);
});

test("another workspace, an AI client, an unknown action and a bad body are refused before the workspace is asked", async () => {
  const w = world();
  const cases = [
    [ask({ workspaceId: "ws-b" }), session(), 409],
    [ask(), session({ actorClientId: "some-ai" }), 403],
    [ask({ app: "nothing" }), session(), 404],
    [ask({ action: "missing" }), session(), 404],
    // A tool is never reached here, by its action's id or its own name.
    ...["create", "number", "project_ids", "open_project"].map((action) => [ask({ action, args: {} }), session(), 404]),
    [ask({ args: {} }), session(), 400],
    [ask({ args: { path: 3 } }), session(), 400],
    [ask({ args: { path: SHEET, more: "x" } }), session(), 400],
    [ask({ args: [] }), session(), 400],
    [ask({ extra: 1 }), session(), 400],
    [ask({ args: { path: "x".repeat(5000) } }), session(), 400],
    ["not json", session(), 400],
    [{}, session(), 400],
  ];
  for (const [body, by, status] of cases) assert.equal((await w.send(body, by)).status, status, JSON.stringify(body).slice(0, 120));
  assert.equal((await handleAppAction(new Request("https://x" + APP_ACTION_PATH), w.store, session())).status, 405);
  assert.deepEqual(w.asked, []);
});

test("refused while the app is off, and not by the switch for its tools", async () => {
  const w = world();
  await setPluginEnabled(w.store, "context-projects", false);
  assert.equal((await w.send(ask())).status, 200);
  w.asked.length = 0;
  await setPluginEnabled(w.store, "context-app-projects", false);
  const response = await w.send(ask());
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "app_off" });
  assert.deepEqual(w.asked, []);
});

test("over the workspace's budget it answers that, and a workspace not on its object says it doesn't know", async () => {
  const over = world({ admitted: false });
  assert.equal((await over.send(ask())).status, 429);
  assert.equal(over.asked.includes("list"), false);
  const bucket = await handleAppAction(post(ask()), { get: async () => ({ etag: "s", text: async () => projectsOnFile() }) }, session());
  assert.deepEqual(await bucket.json(), { known: false, steps: [] });
});

test("a list the object couldn't give is unknown, never empty", async () => {
  const steps = async (lifecycle) => {
    const objectBots = objectFirstBots({ client: { botsState: async () => null, lifecycle }, home: "object", scope: "team", names: [], workspaceId: "ws_fake" });
    return await runAppRead(appRead("projects", "unreached"), { store: { objectBots }, args: { path: SHEET } });
  };
  const unknown = { known: false, steps: [] };
  assert.deepEqual(await steps(undefined), unknown);
  assert.deepEqual(await steps({ unknown: async () => ({ served: false }) }), unknown);
  assert.deepEqual(await steps({ unknown: async () => { throw new Error("overloaded"); } }), unknown);
  assert.deepEqual(await steps({ unknown: async () => ({ served: true, unknown: [] }) }), { known: true, steps: [] });
});

test("a read for screens is no tool, and the store it's handed can't write", async () => {
  const read = appRead("projects", "unreached");
  assert.equal(appTool(read.name, {}), null);
  assert.equal(appRead("projects", "number"), null);
  let wrote = 0;
  let handed = null;
  const change = async () => (wrote += 1);
  await runAppRead(read, { args: { path: SHEET }, store: { get: async () => null, put: change, delete: change, copy: change, replaceInObject: change,
    get objectBots() { return void (handed = this); } } });
  const store = handed;
  for (const name of ["put", "delete", "copy", "replaceInObject"]) await assert.rejects(store[name]("a"), { code: "WRITE_BUDGET_EXCEEDED" }, name);
  assert.equal(wrote, 0);
  const [app] = bundledApps;
  const { unreached: _dropped, ...bindings } = app.bindings;
  assert.throws(() => registerApps([{ ...app, bindings }]), /Unbound app tool app:projects\.unreached/);
});

const sheet = (step, name) => `id,step,type,owner,approvers,state\n${step},${step},blocking,Forge,${name},waiting\n`;
const about = (id) => `---\nid: ${id}\nstatus: in progress\npriority: P2\nbuilder: Forge\nowner: Forge\n---\n# ${id}\n`;

test("the screen's read and orient's health answer agree, for the owner and for someone the sheet is hidden from", { skip }, () =>
  inSwitched({ "projects/orbit/about.md": about("ALICE-1"), "projects/harbor/about.md": about("ALICE-2") }, async (w) => {
    await w.write({ path: SHEET, content: sheet("brief", "Grace") });
    await w.write({ path: OTHER, content: sheet("qa", "Lin") });
    const screen = async (path) => {
      const response = await w.post(APP_ACTION_PATH, ask({ workspaceId: "pAlice", args: { path } }), w.token);
      return [response.status, await response.json()];
    };
    // The call the manifest itself names.
    const { tool, args } = bundledApps[0].manifest.actions.find(({ id }) => id === "unreached").agent;
    const health = async () => (await w.tool(tool, args)).text;
    const both = async (path, step, name) => {
      const [status, answer] = await screen(path);
      assert.equal(status, 200, JSON.stringify(answer));
      const said = (await health()).split("\n").filter((line) => line.startsWith(`- ${path}, step `));
      assert.equal(answer.steps.length, said.length, `${path}: ${said}`);
      assert.deepEqual(answer, { known: true, steps: name === null ? [] : [{ step, name }] });
      if (name !== null) assert.match(said[0], new RegExp(`"${step}".*${name}`));
    };
    await both(SHEET, "brief", "Grace");
    await both(OTHER, "qa", "Lin");
    // An owner's connection without private access, and the sheet held back to owners.
    const notes = [{ path: SHEET, visibility: "private" }];
    await workspaceClient(w.env, "pAlice").rules.put({ etag: "m.3", accessVersion: 1, folders: ["areas", "projects"].map((prefix) => ({ prefix, visibility: "team" })), notes }, "member");
    await both(SHEET, "brief", null);
    await both(OTHER, "qa", "Lin");
    // Someone else, an editor here, who may not open it.
    await w.holdSheetBack();
    await both(SHEET, "brief", null);
    await both(OTHER, "qa", "Lin");
    // Hidden and never there are one answer.
    assert.deepEqual(await screen(SHEET), await screen("projects/never-made/lifecycle.csv"));
    // An AI connection reaches the tool and never this route.
    assert.equal((await w.post(APP_ACTION_PATH, ask({ workspaceId: "pAlice" }), w.ownerToken)).status, 403);
    await w.turn(false);
    assert.deepEqual(await screen(OTHER), [403, { error: "app_off" }]);
  }));
