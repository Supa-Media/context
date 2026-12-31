// The org chart is the position notes (Dev, 2026-12-20: "keep the notes as the source of truth for the org chart
// structure, we should not be duplicating state"; docs/decisions/identity-and-access/org-chart-is-the-notes.md).
// Over the real workspace object: its chart read answers the seats its own notes' front matter gives now, a saved
// note moves a seat on the next read with nothing published, and no seat is ever written to the chart row.
import assert from "node:assert/strict";
import test from "node:test";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { orgChart } from "../src/workspaceStore/orgChart.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { positionOfNote } from "../src/organization/positionsFromNotes.js";

const workspaceId = "ws_chart";

async function world(notes) {
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => workspaceId },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => promise.catch(() => {}),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const env = {
    CONTEXT_ORG_CORE: "on",
    CONTEXT_POSITION_ACTOR_LINKS: "on",
    GATEWAY_SECRET: "fixture-only-secret-not-for-deployment",
    WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: (request) => object.fetch(request) }) },
  };
  const object = new WorkspaceStore(state, env);
  const raw = object.ready();
  raw.rows.pinWorkspace(workspaceId);
  const folders = ["organization", "organization/positions", "organization/positions/lead", "organization/positions/cto", "areas", "areas/infra"];
  raw.rows.put(folders.map((path, index) => ({ id: `folder-${index}`, path, kind: "folder", at: 1 })));
  const ids = new Map();
  let next = 0;
  async function save(path, body) {
    if (!ids.has(path)) ids.set(path, String(++next).padStart(12, "0"));
    const noteId = "0199a000-0000-7000-8000-" + ids.get(path);
    const storageKey = `notes/${noteId}.md`;
    const { etag } = await raw.objects.put(storageKey, body);
    raw.rows.put([{ id: `row-${noteId}`, path, noteId, storageKey, etag, uploaded: Date.now(), size: body.length, kind: "file", at: 2 + next }]);
  }
  for (const [path, body] of Object.entries(notes)) await save(path, body);
  raw.rows.setHome("object");
  raw.rows.setEncryption("none");
  raw.rows.markBackfilled(1);
  const client = workspaceClient(env, workspaceId);
  return { save, chart: () => client.readDecision({ decisionId: "chart" }), raw, sql: object.meter.sql };
}

const cto = (actor) => `---\npos: pos-3\ntitle: CTO\nkind: bot\nactor: ${actor}\nreports_to: lead\n---\n# CTO\n`;
const NOTES = {
  "organization/positions/lead/about.md": "---\npos: pos-1\ntitle: Lead\nkind: human\nactor: user-lead\n---\n# Lead\n",
  "organization/positions/cto/about.md": cto("old-bot"),
  "areas/infra/about.md": "---\nposition: cto\n---\n# Infra\n",
};

test("a seat says its place in the order only when its note has a number, and nothing else changes", () => {
  const seat = (properties) => positionOfNote({ path: "organization/positions/lead/about.md", properties: { kind: "bot", ...properties } }, true);
  assert.equal(seat({ order: "2" }).order, 2);
  assert.equal("order" in seat({ order: "first" }), false);
  assert.equal("order" in seat({}), false);
});

test("a person's seat says the handle its note names them by, and never one that isn't a handle", () => {
  const seat = (properties) => positionOfNote({ path: "organization/positions/lead/about.md", properties }, true).handle;
  assert.equal(seat({ kind: "human", actor: "user-lead", holder: "@ada" }), "@ada");
  assert.equal(seat({ kind: "human", actor: "@ada" }), "@ada");
  assert.equal(seat({ kind: "human", actor: "user-lead", holder: "user-lead" }), undefined);
  assert.equal(seat({ kind: "human", holder: "@ada" }), undefined, "nobody holds it");
  assert.equal(seat({ kind: "bot", actor: "planner", holder: "@ada" }), undefined);
});

test("the workspace object's chart is its position notes, read again on every call", async () => {
  const w = await world(NOTES);
  const first = await w.chart();
  assert.equal(first.ok, true, JSON.stringify(first));
  const seat = first.decision.record.mailSeats.find((s) => s.id === "pos-3");
  assert.equal(seat.actor, "old-bot");
  assert.equal(seat.parent, "pos-1");
  assert.deepEqual(seat.areas, ["infra"]);
  assert.deepEqual(seat.aliases, ["cto"]);

  // Anyone's save of the note (the Dec 20 CTO swap was a bot's) moves the seat on the next read: no publish step.
  await w.save("organization/positions/cto/about.md", cto("new-bot"));
  const after = await w.chart();
  const moved = after.decision.record.mailSeats.find((s) => s.id === "pos-3");
  assert.equal(moved.actor, "new-bot");
  // A new holder's time starts at the handover, so the former holder's mail stays theirs.
  assert.ok(moved.since >= seat.since);
  assert.equal(orgChart(w.sql).seats.find((s) => s.id === "pos-3").actor, "new-bot");

  // Nothing about the seats was written to the chart row.
  const rows = w.sql.exec("SELECT record FROM ws_decisions WHERE id = 'chart'").toArray();
  assert.ok(rows.every((row) => !/mailSeats|new-bot|old-bot/.test(row.record)));
});

test("a position note whose text changed is read again even when its row's version lags behind", async () => {
  // A save records its new version on the row, but never fails for it (`collabReplace.js` `recordVersion`): the facts
  // read the text's own version, so the chart must notice the change by that version too, or it keeps the old seat.
  const w = await world(NOTES);
  assert.equal(orgChart(w.sql).seats.find((s) => s.id === "pos-3").actor, "old-bot");
  const row = w.sql.exec("SELECT storage_key FROM ws_rows WHERE path = 'organization/positions/cto/about.md'").toArray()[0];
  await w.raw.objects.put(row.storage_key, cto("new-bot"));
  assert.equal(orgChart(w.sql).seats.find((s) => s.id === "pos-3").actor, "new-bot");
});

test("linked bot actors follow card edits and fail closed when mail names collide", async () => {
  const bot = "bots/ada/forge/about.md";
  const w = await world({ ...NOTES, "organization/positions/cto/about.md": cto('"[[bots/ada/forge/about]]"'), [bot]: "---\nbot: Forge\nmail_name: forge\n---\n" });
  const actor = () => orgChart(w.sql).seats.find((s) => s.id === "pos-3").actor;
  assert.equal(actor(), "forge");
  await w.save(bot, "---\nbot: Forge\nmail_name: renamed\n---\n");
  assert.equal(actor(), "renamed", "card text version invalidates the cached chart");
  await w.save("bots/other/other/about.md", "---\nbot: Other\nmail_name: renamed\n---\n");
  assert.equal(actor(), null, "a duplicate mail name cannot hold the seat");
});
