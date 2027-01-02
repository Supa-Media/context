// Organization as an app with a switch (Seyi, 2027-01-02: "off should never remove the underlying files, but it should remove
// the UI and stop the functionality of the app"; docs/decisions/app-and-console/organization-apart.md). On until somebody turns
// it off. Off answers as a build without it does, and everything is as it was when it is on again. Fake values only.
//
// Sabotage, confirmed: `seatsFromNotes` not asking the switch → the object's two tests fail; `positionsHere` taking the part
// whatever the switch says → the owner's vote lands and the gateway's test fails; no `app` on the position routines → the
// count and the alarm do; `indexPositionLine` reading the switched chart → the answered ask comes back.
import assert from "node:assert/strict";
import { test } from "node:test";

import { bundledApps } from "../src/apps/catalog.js";
import { APP_ACTION_PATH } from "../src/http/appActionRoute.js";
import comments from "../../../packages/shared/src/comments.cjs";
import { CONTEXT_PLUGINS } from "../src/plugins/catalog.js";
import { ENABLEMENT_KEY } from "../src/plugins/enablement.js";
import { obligations, ROLE_MAIL_DUE_MS } from "../src/workspaceStore/obligations.js";
import { TEX, TEX_MAIL_DUE_MS } from "../src/workspaceStore/texInbox.js";
import { appsOff } from "../src/workspaceStore/appsOff.js";
import { SEAT, world } from "./chartApartWorld.mjs";
import { chart, DatabaseSync, fixture, gate } from "./helpers/authorityFixture.mjs";
import { inSwitched } from "./projectsSwitchedWorld.mjs";

const APP = "context-app-organization";
const tell = (w, off) => w.client.facts({ ask: "appsOff", ...(off ? { off: ["organization"], on: [] } : { off: [], on: ["organization"] }) });
const rowsOf = (w, table) => w.db.exec(`SELECT * FROM ${table} ORDER BY 1, 2`).toArray().map((row) => ({ ...row }));

test("Organization has one switch, on until somebody turns it off, and takes no tool of Context's", () => {
  const [row, ...others] = CONTEXT_PLUGINS.filter(({ id }) => /organization/.test(id));
  assert.deepEqual([row.id, row.context.defaultEnabled, row.context.tools, others], [APP, true, [], []]);
});

test("turned off, the object has no positions and owes nobody an ask; on again, the same holders since the same time", async () => {
  const w = await world();
  const before = w.seats();
  assert.equal(before.length, 2);
  await w.ask("Which blue?");
  assert.equal((await w.owed("forge")).length, 1);
  const kept = () => [rowsOf(w, "ws_position_mail"), rowsOf(w, "ws_seat_since"), w.textOf(SEAT)];
  const was = kept();

  await tell(w, true);
  assert.deepEqual(w.seats(), []);
  assert.deepEqual(await w.owed("forge"), []);
  await w.object.alarm();
  assert.deepEqual(kept(), was, "nothing kept is changed or lost");

  await tell(w, false);
  assert.deepEqual(w.seats(Date.now() + 60_000), before);
  assert.equal((await w.owed("forge")).length, 1);
});

test("an ask answered while it is off stays answered, and nothing new is opened for a position", async () => {
  const w = await world();
  w.seats();
  await w.ask("Which blue?");
  await tell(w, true);
  await w.line({ from: "forge", to: "role:pos-1", mailKind: "note", text: "The dark one." });
  await w.ask("And which green?");
  await tell(w, false);
  assert.deepEqual(await w.owed("forge"), []);
  assert.deepEqual(rowsOf(w, "ws_position_mail").filter((row) => Number(row.pending) === 1), []);
  assert.deepEqual(w.db.exec("SELECT receipt FROM ws_obligations").toArray().filter(({ receipt }) => receipt === null), []);
});

test("in a comment too: a question back while it is off answers nothing, and an answer does", async () => {
  const PLAN = "projects/plan.md";
  const w = await world({ settings: { CONTEXT_COMMENT_ROLES: "on", CONTEXT_MAIL_ROWS: "on", CONTEXT_FOUR_MESSAGES: "on" } });
  await w.save(PLAN, "# Plan\n\nThe launch is Monday.\n");
  let clock = Date.now() - 60_000;
  const said = async (outcome) => {
    assert.equal(outcome.error, undefined);
    await w.save(PLAN, comments.applyChanges(w.textOf(PLAN), outcome.changes));
    return outcome.id;
  };
  const at = () => new Date((clock += 1_000)).toISOString();
  const thread = await said(comments.addThread(w.textOf(PLAN), { quote: "launch", author: "@ada", body: "@role:pos-3 is it ready?", at: at() }));
  const reply = (body) => said(comments.appendEvent(w.textOf(PLAN), { thread, kind: "comment", author: "forge", body, at: at() }));
  const open = () => rowsOf(w, "ws_obligations").filter(({ owed_by: by, receipt }) => by === "pos-3" && receipt === null).length;
  assert.equal(open(), 1);
  await tell(w, true);
  await reply("@quill can you check?");
  assert.equal(open(), 1, "asking somebody else is not an answer");
  await reply("Yes, it is ready.");
  assert.equal(open(), 0);
});

test("what an assistant handles is not handed back while it is off: it has its whole time again", async () => {
  const w = await world();
  const owed = obligations(w.db);
  const at = Date.now();
  owed.open({ source: "mail", noteId: "n1", thread: "t1", position: "pos-1", owedBy: "acct-ada", handledBy: "forge", via: "assistant", power: "mail", at: at - 2, due: at - 1 });
  const row = () => ({ ...w.db.exec("SELECT via, handled_by, due_at FROM ws_obligations WHERE note_id = 'n1'").toArray()[0] });
  assert.equal(row().handled_by, "forge");
  await tell(w, true);
  assert.deepEqual(w.raw.obligationsDue.run(at), []);
  assert.deepEqual(row(), { via: "assistant", handled_by: "forge", due_at: at + ROLE_MAIL_DUE_MS });
  await tell(w, false);
  assert.equal(w.raw.obligationsDue.run(Date.now() + ROLE_MAIL_DUE_MS + 1).length, 1);
  assert.equal(row().via, "returned");
});

test("turned on again, an ask due a minute later has its whole time first, and Tex's has Tex's two hours", async () => {
  const w = await world();
  const owed = obligations(w.db);
  const at = Date.now();
  for (const [noteId, handledBy] of [["n1", "forge"], ["n2", TEX]])
    owed.open({ source: "mail", noteId, thread: "t1", position: "pos-1", owedBy: "acct-ada", handledBy, via: "assistant", power: "mail", at, due: at + 60_000 });
  const left = () => w.db.exec("SELECT due_at FROM ws_obligations ORDER BY note_id").toArray().map(({ due_at: due }) => due);
  await tell(w, true);
  w.raw.obligationsDue.run(at + 60_000);
  assert.deepEqual(left(), [at + 60_000 + ROLE_MAIL_DUE_MS, at + 60_000 + TEX_MAIL_DUE_MS]);
  w.db.exec("UPDATE ws_obligations SET due_at = ?", at + 60_000);
  await tell(w, false);
  const [bot, tex] = left();
  assert.ok(bot >= at + ROLE_MAIL_DUE_MS && tex >= at + TEX_MAIL_DUE_MS && tex < at + ROLE_MAIL_DUE_MS);
  assert.deepEqual(w.raw.obligationsDue.run(at + 120_000), []);
});

test("with grants published, the positions are unknown while it is off, never none, and a mail-reach policy still has them", async () => {
  const w = await world();
  await w.client.createDecision({ decisionId: "chart", record: { links: [], rules: [], authorizedHumans: {} } });
  const seats = async () => (await w.client.readDecision({ decisionId: "chart" })).decision.record.mailSeats;
  const reach = async () => (await w.client.botsPosition({ action: "reach", as: "mail-policy", by: "forge", scope: "team" })).seats.map(({ id }) => id).sort();
  assert.equal((await seats()).length, 2);
  assert.deepEqual(await reach(), ["pos-1", "pos-3"]);
  await tell(w, true);
  assert.equal(await seats(), null, "a question for a lead is refused, never given to a stand-in");
  assert.deepEqual(await reach(), ["pos-1", "pos-3"]);
});

test("a position note changed while it is off is read when it is on again", async () => {
  const w = await world();
  w.seats();
  await tell(w, true);
  await w.save(SEAT, w.textOf(SEAT).replace("actor: forge", "actor: anvil"));
  assert.deepEqual(w.seats(), []);
  await tell(w, false);
  assert.equal(w.seats().find(({ id }) => id === "pos-3").actor, "anvil");
});

test("turned off, nobody decides anything by the chart, the owner included, and the grants wait", { skip: !DatabaseSync }, async () => {
  const { act, review, writes, calls, settings: kept } = fixture("launch");
  await act({ action: "configure", expectedVersion: 0, chart });
  const opened = await act({ action: "open", ...gate });
  const vote = { action: "vote", id: opened.id, expectedVersion: opened.version, outcome: "approve" };
  const settings = (text) => kept.set(ENABLEMENT_KEY, text);
  settings(JSON.stringify({ version: 1, enabled: [], disabled: [APP] }));
  const view = await act({ action: "chart" });
  assert.deepEqual([view.chart, view.myPositions], [null, []]);
  for (const refused of [
    () => act({ action: "open", ...gate }),
    () => act({ ...vote, position: "lead" }),
    () => review({ ...vote, position: "reviewer" }),
    () => act({ action: "retry", id: opened.id, expectedVersion: opened.version }),
    () => act({ action: "configure", expectedVersion: 1, chart: { positions: [], links: [], rules: [], authorizedHumans: {} } }),
  ]) await assert.rejects(refused(), /unavailable or stale/);
  assert.equal((await act({ action: "read", id: opened.id })).status, "pending");
  assert.deepEqual([writes(), calls.length], [0, 0]);
  // Settings nobody can read turn nothing off: the chart decides as it did.
  settings("{ not json");
  assert.notEqual((await act({ action: "chart" })).chart, null);
  settings(JSON.stringify({ version: 1, enabled: [APP], disabled: [] }));
  await assert.rejects(act({ ...vote, position: "lead" }), /not confirmed/);
  assert.equal(writes(), 1, "the owner's vote lands again");
});

test("a position's routines stop with it, the Apps page says how many first, and no note changes", () => {
  const ROUTINE = "organization/positions/ledger/routines/daily/close.md";
  const NOTES = {
    "organization/positions/ledger/about.md": "---\npos: pos-2\ntitle: Books\nkind: bot\nactor: ledger\n---\n# Books\n",
    [ROUTINE]: "---\nat: 9:00 am\n---\nClose the books.\n",
    "bots/ledger/about.md": "---\nholder: Ledger\nbot: grok\nbelongs_to: \"@alice\"\n---\n# Ledger\n",
  };
  return inSwitched(NOTES, async (w) => {
    const waiting = () => w.store.sql.exec("SELECT COUNT(*) AS n FROM ws_area_routines WHERE next_at IS NOT NULL").toArray()[0].n;
    const told = async () => (await w.tool("orient", { about: "tools" }), await w.settled());
    const screen = async () => {
      const response = await w.post(APP_ACTION_PATH, { workspaceId: "pAlice", app: "organization", action: "stopping", args: {} }, w.token);
      return [response.status, await response.json()];
    };
    const { tool, args } = bundledApps.find(({ manifest }) => manifest.id === "organization").manifest.actions.find(({ id }) => id === "stopping").agent;
    w.store.areaRoutines.run();
    assert.equal(waiting(), 1);
    assert.deepEqual(await screen(), [200, { known: true, routines: 1 }]);
    assert.match((await w.tool(tool, args)).text, /1 routine runs for positions here\. Turning Organization off stops it\./);
    const words = () => Promise.all(Object.keys(NOTES).map((path) => w.read(path)));
    const written = await words();

    await w.turn(false, APP);
    assert.deepEqual(await screen(), [403, { error: "app_off" }]);
    await told();
    assert.equal(appsOff(w.store.sql).isOn("organization"), false, "the object is told");
    w.store.areaRoutines.run();
    assert.equal(waiting(), 0);
    assert.deepEqual(await words(), written);

    await w.turn(true, APP);
    await told();
    w.store.areaRoutines.run();
    assert.equal(waiting(), 1);
    assert.deepEqual(await words(), written);
  });
});
