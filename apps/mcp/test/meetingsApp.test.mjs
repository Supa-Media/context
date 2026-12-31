// Meetings as an app of its own (SUPA-543; docs/decisions/app-and-console/app-removal.md): on for every workspace that
// never chose, off when its owner says so, and the same meetings there when it is turned on again. Fake values only.
// What being off does to a meeting that is still being recorded is `meetings/turnedOff.test.mjs`.
//
// Sabotage: `startsOff: true` in the manifest → "never chose" fails; the tools' switch renamed → "turned its tools off
// before" fails; the list read page by page → "a workspace of 70,000 notes" fails.
import assert from "node:assert/strict";
import { test } from "node:test";

import { admitAppAction } from "../src/apps/admission.js";
import { INDEX_PATH } from "../src/apps/indexes.js";
import { runAppTool } from "../src/apps/run.js";
import { appTool } from "../src/apps/tools.js";
import { CONTEXT_PLUGINS } from "../src/plugins/catalog.js";
import { ENABLEMENT_KEY } from "../src/plugins/enablement.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { toolsForSession } from "../src/tools/advertised.js";
import { servedListingStore } from "../src/tree/served.js";
import { inSwitched } from "./projectsSwitchedWorld.mjs";
import { withServedTree } from "./servedTree.mjs";

const APP = "context-app-meetings";
const TOOLS = "context-meetings";
const meeting = (title, day) => `---\ntype: meeting\nstarted: 2026-09-${day}T09:00:00.000Z\nduration: 30m\nattendees: [Ada]\n---\n\n# ${title}\n\n## Summary\n\nTalked.\n\n## Transcript\n\nsaid ${title}\n`;
const FIRST = "areas/meetings/2026-09-03-budget-ab12cd34.md";
const SECOND = "areas/team/planning.md";
const NOTES = { [FIRST]: meeting("Budget", "03"), [SECOND]: meeting("Planning", "04"), "areas/plain.md": "# Plain\n" };

const owner = { scope: "private", workspaceId: "w", role: "owner", actorUserId: "a", grantId: "g",
  scopes: ["context:read", "context:write", "context:private"] };
/** Which of Meetings' tools an assistant is offered in a workspace whose settings file says this, or that has none. */
async function offered(settings) {
  const store = { env: {}, get: async (key) => (key === ENABLEMENT_KEY && settings ? { text: async () => JSON.stringify({ version: 1, ...settings }) } : null) };
  return (await toolsForSession(owner, store, { shape: "all" })).map(({ name }) => name).filter((name) => /meeting/.test(name)).sort();
}
const BOTH = ["list_meetings", "read_meeting"];

/** What the app and its tools answer: the paths listed, the paths in its index, and one meeting read. */
async function seen(w) {
  const listed = await w.tool("fetch", { id: "meetings:" });
  const response = await w.post(INDEX_PATH, { app: "meetings", index: "notes", version: 1 }, w.token);
  const index = await response.json();
  await w.settled();
  return { listed, index, read: await w.tool("fetch", { id: FIRST, args: { transcript: true } }) };
}
const pathsIn = (text) => [FIRST, SECOND, "areas/plain.md"].filter((path) => text.includes(path));

test("Meetings has one switch for the app and one for its tools, both on until somebody turns them off", () => {
  const rows = CONTEXT_PLUGINS.filter(({ id }) => /meetings/.test(id));
  assert.deepEqual(rows.map(({ id, context }) => [id, context.defaultEnabled, context.tools]), [[APP, true, []], [TOOLS, true, BOTH]]);
});

test("a workspace that never chose keeps Meetings, with a settings file about other things or none", async () => {
  assert.deepEqual(await offered(null), BOTH);
  assert.deepEqual(await offered({ enabled: ["context-app-projects"], disabled: ["context-forms"] }), BOTH);
});

test("a workspace that turned its tools off before Meetings was an app keeps them off, and keeps the app", async () => {
  assert.deepEqual(await offered({ enabled: [], disabled: [TOOLS] }), []);
  await inSwitched(NOTES, async (w) => {
    await w.raw(JSON.stringify({ version: 1, enabled: [], disabled: [TOOLS] }));
    const now = await seen(w);
    assert.match(now.listed.text, /turned off/);
    assert.deepEqual(now.index.notes.map(({ path }) => path).sort(), [FIRST, SECOND]);
  }, { undecided: true });
});

test("turned off and on again, a workspace finds the same meetings and its notes were never touched", () =>
  inSwitched(NOTES, async (w) => {
    const before = await seen(w);
    assert.deepEqual(pathsIn(before.listed.text), [FIRST, SECOND]);
    assert.deepEqual(before.index.notes.map(({ path }) => path).sort(), [FIRST, SECOND]);
    assert.match(before.read.text, /said Budget/);
    const words = () => Promise.all(Object.keys(NOTES).map((path) => w.read(path)));
    const written = await words();

    await w.turn(false, APP);
    const off = await seen(w);
    assert.match(off.listed.text, /turned off/);
    assert.deepEqual(off.index, { error: "app_disabled" });
    assert.match((await w.tool("read_note", { path: SECOND })).text, /said Planning/, "a meeting's note opens like any other");
    assert.deepEqual(await words(), written);

    await w.turn(true, APP);
    const again = await seen(w);
    assert.equal(again.listed.text, before.listed.text);
    assert.deepEqual(again.index, before.index);
    assert.deepEqual(await words(), written);
  }, { undecided: true }));

test("a workspace of 70,000 notes still lists its meetings within what one app call may ask for", async () => {
  const keys = [FIRST, ...Array.from({ length: 70_000 }, (_, at) => `areas/notes/${at}.md`)];
  const store = servedListingStore(withServedTree({
    async list() { return { objects: keys.map((key) => ({ key, size: 1, uploaded: new Date(0), etag: "e" })), truncated: false }; },
    async get(key) { return key === FIRST ? { etag: "e", text: async () => NOTES[FIRST] } : null; },
  }));
  const args = { limit: 5 };
  const answer = await runAppTool(appTool("list_meetings", args), { store, scope: "private", rules: [], overrides: new PrivacyOverrides(), args, options: {} });
  assert.ok(!answer.isError && answer.content[0].text.includes(FIRST), answer.content[0].text.slice(0, 200));
});

test("a workspace still kept in its bucket reads its meetings while its object can't answer", async () => {
  const at = (home) => ({ objectReading: { home, client: { facts: async () => { throw new Error("reset"); } } } });
  assert.equal(await admitAppAction(at("bucket"), { app: "meetings", action: "read" }), true);
  assert.equal(await admitAppAction(at("object"), { app: "meetings", action: "read" }), false);
});
