/**
 * Projects as the workspace object runs it (`packages/projects/object/projectObject.js`): each thing it registers reaches the
 * real watch behind it, asked through the object's own check-in, close, save, move and alarm. Fake values only.
 *
 * Sabotage: take any one hook out of `start`, or `gap` or `onMove` off the stalls job → the assertion naming it fails.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { bootstrapDocs } from "../src/workspaceStore/bootstrapDocs.js";
import { projectsOnHere } from "./helpers/projectsOn.mjs";
import { cardText, objectOf } from "./texBotsWorld.mjs";

const ABOUT = "projects/a/about.md";
const SHEET = "projects/a/lifecycle.csv";
const DAY = 86_400_000;
const about = (lines = "") => `---\nstatus: in progress\nowner: Ledger\nassignee: Ledger\n---\n\n## Timeline\n\`\`\`csv\nstep,owner,due\n${lines}\n\`\`\`\n`;

/** An object where Ledger holds project `a`, a pinned lifecycle step in it is Ledger's, and Helper is another bot. */
async function world(t, { env = {}, lines = {} } = {}) {
  t.mock.method(console, "log", () => {});
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true }));
  const w = await objectOf("ws_fake", { lines: { system: null, ...lines }, env: { CONTEXT_LIFECYCLE_PINNED: "on", ...env } });
  projectsOnHere(w.store.sql);
  w.store.rows.put(["bots/nora/helper", "projects", "projects/a", "projects/b"].map((path, i) => ({ id: `g-${i}`, path, kind: "folder", at: 1 })));
  w.store.members.setMeta("identity", { kind: "personal", slug: "nora" });
  await w.put(10, "bots/nora/helper/about.md", cardText({ holder: "Helper", mail_name: "helper", bot: "helper", system: null }));
  const noteId = await w.put(20, ABOUT, about());
  w.store.rows.put([{ id: "row-21", noteId: "0199a000-0000-7000-8000-000000000021", path: SHEET, kind: "file", storageKey: "files/0199a000-0000-7000-8000-000000000021.csv", etag: "e", at: 2 }]);
  const text = "id,step,type,owner,approvers,due,state,by,at,link,approved\nbrief,Write the brief,blocking,Ledger,,,active,,,,\n";
  assert.deepEqual((await w.call("ws.lifecycle.saved", { path: SHEET, text, scope: "private" })).served, true);
  await w.settle();
  return { ...w, noteId };
}

test("a check-in and a close reach Projects: its row, its step, the one holder, a refused block and a pinned step", async (t) => {
  const { call } = await world(t);
  const check = await call("ws.bots.check", { bot: "Ledger", scope: "private", work: true, block: { project: true, on: "Helper", workKey: "k", task: "t" } });
  assert.deepEqual(check.projects.map((row) => row.path), [ABOUT], "work");
  const [step] = check.items.filter((item) => item.note === SHEET);
  assert.deepEqual([step.lifecycle.step, step.lifecycle.pinned], ["brief", true], "describe");
  assert.deepEqual([step.assignee, step.holds], ["Ledger", true], "mark");
  assert.equal(check.handTo, "helper", "refused");
  const closed = await call("ws.bots.close", { bot: "ledger", path: SHEET, scope: "private", where: "here", reason: "done" });
  assert.deepEqual(closed.pinned.map((each) => each.step), ["brief"], "pinned");
});

test("a save, a move, a late step and a bot that left its project reach Projects' watches", async (t) => {
  const { object, store, noteId, settle } = await world(t);
  const saved = () => Number(store.sql.exec("SELECT at FROM ws_project_saves WHERE note_id = ?", noteId).toArray()[0]?.at ?? 0);
  await store.objects.put(`notes/${noteId}.md`, about(`ship,Ledger,${new Date(Date.now() + DAY).toISOString()}`));
  await settle();
  assert.ok(saved() > 0, "noted");

  store.due.touch("stalls");
  // Asked before the alarm: a time asked for in the alarm itself can be a millisecond ahead of it, and waits for the next.
  store.due.isDue("stalls");
  await object.runAlarm();
  await settle();
  const ran = Date.now();
  store.due.isDue("stalls");
  assert.ok(store.due.held().stalls > ran + 60_000, "nothing changed, so the next look is far off");
  store.onTreeChange({ paths: ["projects/b"] });
  store.due.isDue("stalls");
  const next = store.due.held().stalls;
  assert.ok(next <= ran + 60_000, "treeChanged marks the list, and onMove asks for the time again");
  assert.ok(next > ran + 30_000, "gap: not back to back");

  // The alert is an ask in the bot's inbox and a wake of the bot.
  const told = t.mock.method(store.workWake, "noted");
  globalThis.fetch.mock.resetCalls();
  store.apps.of("projects").app.projectStalls.run(Date.now() + 2 * DAY);
  await settle();
  assert.deepEqual(store.apps.of("projects").app.projectStalls.stalls().map((each) => [each.path, each.ownerBot]), [[ABOUT, "ledger"]]);
  assert.ok(globalThis.fetch.mock.callCount() + told.mock.callCount() > 0, "tell");

  const left = t.mock.method(store.apps.of("projects").app.projectLimits, "left");
  store.apps.atRest("ledger", [ABOUT]);
  assert.deepEqual(left.mock.calls.map((each) => each.arguments), [["ledger", [ABOUT]]], "atRest");
});

test("a bot only a lifecycle step waits on gets the first wake of a new inbox, kept while the step is its own", async (t) => {
  const { store, call } = await world(t, { env: { CONTEXT_BOT_RUNNER: "on", CONTEXT_UNIFIED_INBOX: "on" }, lines: { runs_on: "cloudflare", harness: null } });
  assert.deepEqual([store.apps.waiting(), store.apps.waiting("ledger"), store.apps.waiting("helper")], [["ledger"], ["ledger"], []], "waiting");
  store.rows.runnerWorkspace("nora");
  store.sql.exec("DELETE FROM ws_ask_retry");
  const kept = () => store.sql.exec("SELECT bot FROM ws_ask_retry").toArray().map(({ bot }) => bot);
  assert.equal(bootstrapDocs(store), 1);
  store.areaRoutines.inbox.states.run();
  assert.deepEqual(kept(), ["ledger"], "asked again before it is sent, the step is still its own");
  await call("ws.lifecycle.saved", { path: SHEET, text: "id,step,type,owner,approvers,due,state,by,at,link,approved\nbrief,Write the brief,blocking,Ledger,,,done,,,,\n", scope: "private" });
  assert.deepEqual(store.apps.waiting(), []);
});
