// A brand-new project's `assignee:` opens an obligation for its holder, through the real workspace object
// (`workspaceStore.js`, `workspaceStore/projectHolders.js`, SUPA-255). A new note's bytes land before its row, so a
// hook that only looked when bytes landed found no path and logged nothing: on the PR #1021 preview, creating
// `projects/qa-supa255/about.md` with `assignee: QA Bot One` left QA Bot One out of the log, and the hand-on to the next
// holder could not be counted as fulfilled. Fake values only.
//
// Sabotage: drop `store.projectHolders?.saved` from `onTreeChange` in `workspaceStore.js` → the first case fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { durableSqlite } from "./durableSqlite.mjs";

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
    assert.deepEqual(w.store.projectHolders.held().map(({ holder, path }) => [holder, path]), [["qa-bot-one", "projects/fake/about.md"]]);
    w.store.projectLimits.run(Date.now() + 86_400_000);
    assert.equal(w.store.projectLimits.wake(), null, "QA Bot One has no card here, so it is no bot to wait on");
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
