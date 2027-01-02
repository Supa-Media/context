// A brand-new project's `assignee:` opens an obligation for its holder, through the real workspace object
// (`workspaceStore.js`, `packages/projects/object/projectHolders.js`, SUPA-255). A new note's bytes land before its row, so a
// hook that only looked when bytes landed found no path and logged nothing: on the PR #1021 preview, creating
// `projects/qa-supa255/about.md` with `assignee: QA Bot One` left QA Bot One out of the log, and the hand-on to the next
// holder could not be counted as fulfilled. Fake values only.
//
// Sabotage: in the last case, `standInOf` dropped in `projectLadder.js`, or `touchedAt` always 0 in `projectStalls.js` → it fails.
// Sabotage: drop `app.projectHolders?.saved` from `projectSaved.js` → the first case fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { projectsOnHere } from "./helpers/projectsOn.mjs";
import { AWAY_MS } from "../src/projects/rules.js";

const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] };
const about = (assignee, status = "to do") => `---\nstatus: ${status}\nassignee: ${assignee}\n---\n\n# Fake project\n`;

async function world() {
  const { sql, transact } = durableSqlite();
  const waits = [];
  const state = {
    id: { toString: () => "object-obligation-new-project" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => waits.push(promise),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  const object = new WorkspaceStore(state, { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret" });
  const store = object.ready();
  projectsOnHere(store.sql);
  store.rows.pinWorkspace("ws_fake");
  store.rows.put([
    { id: "folder-0", path: "projects", kind: "folder", at: 1 },
    { id: "folder-1", path: "projects/fake", kind: "folder", at: 1 },
  ]);
  store.rows.putRules(RULES, "member");
  store.rows.setHome("object");
  store.rows.markBackfilled(1);
  const call = async (op, body) =>
    await (
      await object.fetch(
        new Request(`https://tex-store.internal/${op}`, {
          method: "POST",
          headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
          body: JSON.stringify(body),
        }),
      )
    ).json();
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await Promise.allSettled(waits.splice(0));
    }
  };
  const events = () => sql.exec("SELECT event, bot FROM ws_obligation_events ORDER BY rowid").toArray().map(({ event, bot }) => `${event}:${bot}`);
  return { store, call, settle, events, restore: () => (globalThis.fetch = realFetch) };
}

test("creating a project's about.md with an assignee opens an obligation for that holder", async () => {
  const w = await world();
  try {
    const id = "0199a000-0000-7000-8000-0000000000b1";
    const answer = await w.call("ws.create", { workspaceId: "ws_fake", path: "projects/fake/about.md", noteId: id, key: `notes/${id}.md`, text: about("QA Bot One"), tier: "team", at: 5 });
    assert.equal(answer.served, true, JSON.stringify(answer));
    await w.settle();
    assert.deepEqual(w.events(), ["opened:qa-bot-one"]);
    // The limits on a project nobody moves read the same holder, in the object's own wiring (`projectLimits.js`).
    assert.deepEqual(w.store.apps.of("projects").app.projectStalls.held().map(({ holder, path }) => [holder, path]), [["qa-bot-one", "projects/fake/about.md"]]);
    w.store.apps.of("projects").app.projectLimits.run(Date.now() + 86_400_000);
    assert.equal(w.store.apps.of("projects").app.projectLimits.wake(), null, "no bot ever checked in here");
  } finally {
    w.restore();
  }
});

test("the created project's holder handed on is fulfilled for them and opened for the next, once each", async () => {
  const w = await world();
  try {
    const id = "0199a000-0000-7000-8000-0000000000b2";
    await w.call("ws.create", { workspaceId: "ws_fake", path: "projects/fake/about.md", noteId: id, key: `notes/${id}.md`, text: about("QA Bot One"), tier: "team", at: 5 });
    await w.settle();
    const written = await w.store.objects.put(`notes/${id}.md`, about("QA Bot Two"));
    const row = w.store.rows.byNoteId(id);
    w.store.rows.put([{ ...row, etag: written.etag, at: 6 }]);
    await w.settle();
    assert.deepEqual(w.events(), ["opened:qa-bot-one", "fulfilled:qa-bot-one", "opened:qa-bot-two"]);
  } finally {
    w.restore();
  }
});

test("a project its offline bot holds goes to its owner, then its area's, then the lead's assistant, read from the workspace's own notes", async () => {
  const w = await world();
  try {
    const NOTES = {
      "bots/ada/worker/about.md": '---\nkind: agent\nholder: Worker\nmail_name: worker\nbelongs_to: "@ada"\n---\n',
      "bots/ada/aide/about.md": '---\nkind: agent\nholder: Aide\nmail_name: aide\nbelongs_to: "@ada"\n---\n',
      "areas/people/ada.md": '---\nkind: person\nholder: "@ada"\ndelegate: Aide\ndead_letter: Boss\n---\n',
      "areas/people/ben.md": '---\nkind: person\nholder: "@ben"\ndelegate: Tex\n---\n',
      "organization/positions/lead/about.md": '---\nid: lead\nkind: human\nholder: "@ada"\nactor: user-ada\n---\n',
      "organization/positions/growth/about.md": '---\nid: growth\nkind: human\nholder: "@ben"\nactor: user-ben\nreports_to: lead\n---\n',
      "organization/positions/builder/about.md": '---\nid: builder\nkind: bot\nholder: Worker\nactor: worker\nreports_to: growth\n---\n',
      "organization/positions/keeper/about.md": '---\nid: keeper\nkind: bot\nholder: Keeper\nactor: keeper\nreports_to: lead\n---\n',
      "bots/ada/keeper/about.md": '---\nkind: agent\nholder: Keeper\nmail_name: keeper\nbelongs_to: "@ada"\n---\n',
      "bots/ada/boss/about.md": '---\nkind: agent\nholder: Boss\nmail_name: boss\nbelongs_to: "@ada"\n---\n',
      "areas/ops/about.md": "---\nposition: keeper\nowner: Keeper\n---\n",
      "projects/fake/about.md": about("Worker", "in progress").replace("---\n\n", "owner: Boss\narea: ops/Metrics\n---\n\n"),
    };
    const folders = new Set(Object.keys(NOTES).flatMap((path) => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"))));
    w.store.rows.put([...folders].map((path, i) => ({ id: `made-${i}`, path, kind: "folder", at: 1 })));
    let n = 0;
    for (const [path, text] of Object.entries(NOTES)) {
      const id = `0199a000-0000-7000-8000-0000000001${String((n += 1)).padStart(2, "0")}`;
      const answer = await w.call("ws.create", { workspaceId: "ws_fake", path, noteId: id, key: `notes/${id}.md`, text, tier: "team", at: 5 });
      assert.equal(answer.served, true, `${path}: ${JSON.stringify(answer)}`);
    }
    await w.settle();
    assert.deepEqual(w.store.apps.of("projects").app.projectLadder({ owner: "Boss", area: "ops/Metrics" }, "projects/fake/about.md"), ["boss", "keeper", "aide"]);
    assert.deepEqual(w.store.apps.of("projects").app.projectLadder({}, "projects/fake/about.md"), ["aide", "boss", "keeper"], "the lead's assistant, who gets their unanswered asks, who reports to them");
    const { inbox } = w.store.areaRoutines;
    const real = inbox.lastCheck;
    const later = Date.now() + 86_400_000;
    const checked = { worker: 1, boss: later, keeper: later, aide: later };
    inbox.lastCheck = (bot) => checked[bot] ?? real(bot);
    assert.deepEqual(w.store.apps.of("projects").app.projectStalls.held().map((each) => each.holder), ["worker"]);
    assert.equal(w.store.apps.of("projects").app.projectLimits.wake(), null, "no bot ever checked in here: nothing is looked over");
    inbox.checks = () => [{ bot: "aide", at: 1 }];
    assert.notEqual(w.store.apps.of("projects").app.projectLimits.wake(), null);
    const [{ noteId }] = w.store.apps.of("projects").app.projectStalls.held();
    const holder = () => w.store.apps.of("projects").app.projectLimits.raisedNow()(noteId, "worker")?.to;
    for (const [i, who] of ["boss", "keeper", "aide"].entries()) {
      w.store.apps.of("projects").app.projectLimits.run(later + i * 3 * 3_600_000);
      assert.equal(holder(), who);
      for (const name of ["boss", "keeper", "aide"]) checked[name] = name === who ? 1 : later + 86_400_000;
      if (who === "keeper") checked.boss = 1;
    }
    // Held by a name that is no bot here: its own while anything in the folder is saved, and up the same order after a day.
    const row = w.store.rows.byNoteId(noteId);
    const written = await w.store.objects.put(`notes/${noteId}.md`, about("Some Project Thread", "in progress").replace("---\n\n", "owner: Boss\n---\n\n"));
    w.store.rows.put([{ ...row, etag: written.etag, at: Date.now() }]);
    await w.settle();
    assert.deepEqual(w.store.apps.of("projects").app.projectStalls.held().map((each) => each.holder), ["some-project-thread"]);
    const thread = () => w.store.apps.of("projects").app.projectLimits.raisedNow()(noteId, "some-project-thread")?.to;
    const quiet = Date.now() + AWAY_MS + 60_000;
    Object.assign(checked, { boss: quiet + AWAY_MS });
    w.store.rows.put([{ id: "log", path: "projects/fake/log.md", kind: "file", noteId: "0199a000-0000-7000-8000-000000000199", at: quiet - 60_000 }]);
    w.store.apps.of("projects").app.projectLimits.run(quiet);
    assert.equal(thread(), undefined, "a note beside it was just saved");
    w.store.apps.of("projects").app.projectLimits.run(quiet + AWAY_MS);
    assert.equal(thread(), "boss");
  } finally {
    w.restore();
  }
});
