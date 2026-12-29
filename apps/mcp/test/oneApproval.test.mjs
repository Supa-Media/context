/**
 * ONE APPROVAL FOR ALL OF A PERSON'S BOTS IN AN ENVIRONMENT (SUPA-316, docs/decisions/app-and-console/computer-logins.md),
 * on their own server kept for bots. The attacks: a colleague's edit of a card, or a card a colleague made in the person's
 * name; words slipped in under the press; an app save that carries what somebody else typed; a changed environment; the
 * same yes on a laptop or on a colleague's server; and a yes taken back that leaves one bot running.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { ownSave } from "../src/store/ownSave.js";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { noteSavers, SETTLE_MS, watchMovedCards } from "../src/workspaceStore/noteSavers.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { CARD, KEPT, loginWorld, noteIdOf, PROD } from "./loginOutWorld.mjs";

const BOXES = { sizedRuns: true, environments: true, memoryMb: 128 * 1024 };
const ALL = { bots: "workspace", dedicated: true };
const NORA = "user_nora";
const ADE = "user_ade";
const SCOUT = "bots/nora/scout/about.md";

/** Nora's server, which her card names, kept for every bot; approved from Ledger's page unless `approved` is false. */
async function office({ approved = true, settings = ALL, facts = BOXES } = {}) {
  const w = await loginWorld({ facts, approved: false });
  w.machines.set("mch_nora", settings);
  w.notes[CARD] = w.notes[CARD].replace("runs_on: computer", "runs_on: computer\ncomputer: mch_nora");
  w.notes[SCOUT] = w.notes[CARD].replace("Keeps the books.", "Looks around.");
  const save = (path, saver, more = {}) => w.savers.noted(`notes/${noteIdOf(path)}.md`, { changed: true, saver, own: true, ...more });
  const edit = (path, saver, more) => {
    w.notes[path] += "\nOne more line.\n";
    save(path, saver, more);
  };
  const scout = { ask: { bot: "scout" }, card: { path: SCOUT, owner: "@nora", mine: true, name: "Scout" } };
  const status = async (of = {}) => (await w.app({ op: "logins-status", ...of.ask }, of.card ? { card: of.card } : {}))[0];
  const press = async (of = {}) => {
    const { version } = await status(of);
    return await w.app({ op: "logins-approve", version, ...of.ask }, of.card ? { card: of.card } : {});
  };
  if (approved) {
    assert.deepEqual(await press(), [{ ok: true }, 200]);
    // Past the minute in which only the exact words that were approved start.
    w.clock.at += SETTLE_MS;
  }
  /** Whether a bot of Nora's would start there with its card and environment as they are now, by the machine's own rule. */
  const starts = async (of = {}, over = {}) => {
    const { readForLogins } = await import("../src/botRunner/computerLogins.js");
    const read = await readForLogins({ path: of.card?.path ?? CARD }, { store: w.vault("nora"), session: {}, env: w.env, readNote: w.gate.readNote });
    const answer = w.machines.admit("mch_nora", { bot: { ownerId: NORA, name: of.ask?.bot ?? "ledger" }, tool: "claude", folder: "@work", dedicated: true, logins: true, environment: "prod", version: read.version, wide: read.wide, starting: true, ...over }, true);
    return answer?.code ?? "starts";
  };
  return { ...w, save, edit, scout, status, press, starts };
}

test("one press covers a bot nobody approved, and a card its person's own AI or bot changed", async () => {
  const w = await office();
  assert.equal(await w.starts(w.scout), "starts");
  const there = await w.status(w.scout);
  assert.deepEqual([there.approved, there.all, there.byAll, there.changed], [true, true, true, null]);
  w.edit(CARD, NORA);
  assert.equal(await w.starts(), "starts");
  assert.equal((await w.status()).approved, true);
  assert.ok(await w.start(), "and it really starts, through the gate");
});

test("a card a colleague changed waits for its person, and the others go on", async () => {
  const w = await office();
  w.edit(CARD, ADE);
  assert.equal(await w.starts(), "loginApproval");
  assert.equal(await w.start(), null);
  const now = await w.status();
  assert.deepEqual([now.approved, now.changed], [false, "others"]);
  assert.equal(await w.starts(w.scout), "starts");
  // Nora's own bot saving over it doesn't make Ade's words hers.
  w.edit(CARD, NORA);
  assert.equal(await w.starts(), "loginApproval");
  // Her press on that bot does: the exact words at once, and her own bots' later changes a minute on.
  assert.deepEqual(await w.press(), [{ ok: true }, 200]);
  assert.equal(await w.starts(), "starts");
  w.edit(CARD, NORA);
  assert.equal(await w.starts(), "loginApproval", "a start that read the card before the press can't lean on it");
  w.clock.at += SETTLE_MS;
  assert.equal(await w.starts(), "starts");
  w.edit(CARD, ADE);
  assert.equal(await w.starts(), "loginApproval", "and Ade's next change is asked about again");
});

test("a card a colleague made in the person's name never runs on the one approval", async () => {
  const w = await office();
  w.save(SCOUT, ADE);
  assert.equal(await w.starts(w.scout), "loginApproval");
});

test("a save that isn't surely one person's is somebody else's", async () => {
  for (const more of [{ own: undefined }, { saver: undefined }, { own: false }]) {
    const w = await office();
    w.edit(CARD, NORA, more);
    assert.equal(await w.starts(), "loginApproval", JSON.stringify(more));
  }
  const by = (more) => ownSave({ userId: NORA, clientId: "some_ai", ...more });
  assert.equal(by({}), true);
  assert.equal(by({ clientId: "context_bot_runner_ledger" }), true);
  for (const more of [{ clientId: "context_console" }, { clientId: "context_data_sync" }, { clientId: "context_texts" }, { clientId: "context_routines" }, { clientId: "context_dreams" }, { clientId: "context_heartbeat" }, { clientId: "context_housekeeping" }, { clientId: "context_tex_machine_run" }, { clientId: "context_bot_runner_" }, { clientId: "context_something_new" }, { clientId: "" }, { clientId: null }, { clientId: undefined }, { userId: null }, { groupChat: true }]) assert.equal(by(more), false, JSON.stringify(more));
});

test("a changed environment covers nobody until it is approved again", async () => {
  const w = await office();
  w.notes[PROD] = w.notes[PROD].replace("echo hello", "echo goodbye");
  assert.equal(await w.starts(), "loginApproval");
  assert.equal(await w.starts(w.scout), "loginApproval");
  assert.equal((await w.status()).changed, "environment");
  // Scout was never approved by itself, and its page says what changed all the same.
  const scout = await w.status(w.scout);
  assert.deepEqual([scout.approved, scout.changed, typeof scout.approvedAt], [false, "environment", "number"]);
  assert.deepEqual(await w.press(), [{ ok: true }, 200]);
  assert.equal(await w.starts(w.scout), "starts");
  // Pressing for the environment settles only the card that was shown.
  w.edit(SCOUT, ADE);
  w.notes[PROD] += "\nOne more line.\n";
  await w.press();
  w.clock.at += SETTLE_MS;
  assert.equal(await w.starts(w.scout), "loginApproval");
});

test("environments approved for all of a person's bots are one circle: a card may go from one to another, and to no other", async () => {
  const w = await office();
  const toDev = () => {
    w.notes[SCOUT] = w.notes[SCOUT].replace("environment: prod", "environment: dev");
    w.save(SCOUT, NORA);
  };
  w.notes[PROD.replace("prod.md", "dev.md")] = w.notes[PROD];
  toDev();
  assert.equal(await w.starts(w.scout), "loginApproval", "nobody approved dev");
  // Pressed for dev on another bot's page: what that press said is "all your bots that use dev, and any you add later".
  w.notes[CARD] = w.notes[CARD].replace("environment: prod", "environment: dev");
  assert.deepEqual(await w.press(), [{ ok: true }, 200]);
  assert.equal(await w.starts(w.scout), "starts");
});

test("words saved after the person was shown the card are not settled by the press", async () => {
  const w = await office({ approved: false });
  w.edit(CARD, ADE);
  const { version } = await w.status();
  const { callWorkspace } = w;
  // Ade saves again between the gateway's read of the card and the object keeping the yes.
  const [answer] = await (async () => {
    const { loginsAct } = await import("../src/botRunner/loginApproval.js");
    const ask = { op: "logins-approve", bot: "ledger", version };
    return await loginsAct(ask, w.vault("nora"), { actorUserId: NORA, flags: [] }, w.env, { path: CARD, owner: "@nora", mine: true, name: "Ledger" }, {
      person: true,
      readNote: w.gate.readNote,
      list: w.gate.listVault,
      computers: async () => null,
      callWorkspace: async (env, workspace, op, fields) => {
        if (fields.act === "approve") w.edit(CARD, ADE);
        return await callWorkspace(env, workspace, op, fields);
      },
    });
  })();
  assert.deepEqual(answer, { ok: true });
  w.clock.at += SETTLE_MS;
  assert.equal(await w.starts(), "loginApproval");
});

test("only on the person's own server kept for bots: never a laptop, and never a colleague's server", async () => {
  const w = await office();
  w.machines.set("mch_nora", KEPT);
  assert.equal(await w.starts(w.scout), "loginApproval");
  w.machines.set("mch_nora", ALL);
  assert.equal(await w.starts(w.scout), "starts");
  // A yes of Nora's is no yes of Ade's, whatever Ade's bot says of itself.
  assert.equal(await w.starts(w.scout, { bot: { ownerId: ADE, name: "scout" } }), "loginApproval");
  // The same server, were it Ade's: she could read what runs there, so Nora says yes to each bot by itself.
  w.sql.exec("UPDATE ws_machines SET row = REPLACE(row, ?, ?) WHERE id = ?", NORA, ADE, "mch_nora");
  assert.equal(await w.starts(w.scout), "loginApproval");
  // From a laptop's page the yes is for that bot alone.
  const laptop = await office({ settings: KEPT });
  assert.equal((await laptop.status()).all, undefined);
  laptop.machines.set("mch_nora", ALL);
  assert.equal(await laptop.starts(laptop.scout), "loginApproval");
});

test("a start that names no version, or a malformed yes, gets nothing from it", async () => {
  const w = await office();
  for (const over of [{ version: undefined }, { wide: undefined }, { wide: "x" }, { wide: { environment: "prod", version: "x", note: "n" } }]) assert.notEqual(await w.starts(w.scout, over), "starts", JSON.stringify(over));
});

test("a running bot keeps its logins when its card changes, and loses them with the environment or the yes", async () => {
  for (const [what, act, left] of [
    ["its card", (w) => w.edit(CARD, ADE), 200],
    ["taken back on another bot's page", (w) => w.app({ op: "logins-withdraw", bot: "scout" }, { card: null }), 403],
    // As for one approved by itself: an edit stops the next start, and what is running ends with the next yes or its own end.
    ["its environment edited, nothing approved yet", (w) => void (w.notes[PROD] += "\nOne more line.\n"), 200],
    ["the changed environment approved", async (w) => ((w.notes[PROD] += "\nOne more line.\n"), await w.press(w.scout)), 403],
  ]) {
    const w = await office();
    w.edit(CARD, NORA);
    const assign = await w.start();
    assert.equal((await w.out(assign)).response.status, 200, what);
    await act(w);
    assert.equal((await w.out(assign)).response.status, left, what);
  }
});

test("taking it back takes back every bot's, and says so", async () => {
  const w = await office();
  await w.press(w.scout);
  assert.equal((await w.status()).backAll, true);
  assert.deepEqual(await w.app({ op: "logins-withdraw" }), [{ ok: true }, 200]);
  assert.equal(await w.starts(), "loginApproval");
  assert.equal(await w.starts(w.scout), "loginApproval");
  assert.equal((await w.status()).backAll, undefined);
});

test("a card that was moved, renamed or brought back is asked about again, and another note isn't", () => {
  const { sql } = durableSqlite();
  const savers = noteSavers(sql, Date.now, () => "e");
  const rows = workspaceRows(sql);
  watchMovedCards(sql);
  const row = (id, path, at) => ({ id, noteId: id, path, kind: "file", at, storageKey: `notes/${id}.md` });
  const mine = (id) => savers.onlyBy(id, NORA);
  rows.put([row("n1", CARD, 1), row("n2", "archive/scout/about.md", 1), row("n3", "a/plan.md", 1)]);
  rows.put([row("n1", CARD, 2)]);
  assert.deepEqual(["n1", "n2", "n3"].map(mine), [true, true, true], "made, or saved in place");
  rows.put([row("n2", SCOUT, 3), row("n3", "b/plan.md", 3)]);
  assert.deepEqual(["n1", "n2", "n3"].map(mine), [true, false, true]);
  sql.exec("UPDATE ws_rows SET gone = 1 WHERE note_id = 'n1'");
  assert.equal(mine("n1"), true);
  sql.exec("UPDATE ws_rows SET gone = 0 WHERE note_id = 'n1'");
  assert.equal(mine("n1"), false);
});

test("the object keeps who saved each note from the write itself, and a miss covers nobody", async () => {
  const { sql } = durableSqlite();
  let objects = null;
  const savers = noteSavers(sql, Date.now, (key) => objects.head(key)?.etag ?? null);
  objects = texObjects(sql, { onPut: savers.noted });
  await objects.put("notes/n1.md", "a", { saver: NORA, own: true });
  assert.equal(savers.onlyBy("n1", NORA), true);
  assert.equal(savers.onlyBy("n1", ADE), false);
  await objects.put("notes/n1.md", "a", { saver: ADE, own: true });
  assert.equal(savers.onlyBy("n1", NORA), true, "the same words are no change");
  await objects.put("notes/n1.md", "b", { saver: NORA });
  assert.equal(savers.onlyBy("n1", NORA), false);
  assert.equal(savers.onlyBy("n3", NORA), false, "a note it doesn't hold under its id");
  const broken = noteSavers({ exec: (query) => { if (query.startsWith("CREATE")) return []; throw new Error("no"); } }, Date.now, () => "e");
  broken.noted("notes/n2.md", { changed: true, saver: NORA, own: true });
  assert.equal(broken.onlyBy("n2", NORA), false);
});

test("Default MCP approval is exact and never grants or revokes another bot's access", async () => {
  const w = await office({ approved: false });
  const via = { person: false, mcpOwner: true };
  const approve = { op: "logins-approve", version: (await w.status()).version };
  w.edit(CARD, NORA);
  assert.notEqual((await w.app(approve, via))[0].ok, true);
  assert.equal((await w.app({ ...approve, version: (await w.status()).version }, via))[0].ok, true);
  assert.equal((await w.status(w.scout)).approved, false);
  assert.equal((await w.app({ op: "logins-withdraw" }, via))[0].ok, true);
  assert.equal((await w.status()).approved, false);
  await w.press();
  assert.match((await w.app({ op: "logins-withdraw" }, via))[0].warning, /Shared approvals remain/);
  assert.equal((await w.status()).byAll, true);
});

test("only the owner's personal MCP connection can explicitly approve or withdraw for all", async () => {
  const w = await office({ approved: false });
  const delegated = { person: false, mcpOwner: true };
  const owner = { ...delegated, mcpPerson: true };
  const status = { op: "logins-status" };
  const [{ version, all }] = await w.app(status, owner);
  assert.equal(all, true);
  assert.equal((await w.app(status, delegated))[0].all, undefined);
  const approve = { op: "logins-approve", version, all: true };
  const withdraw = { op: "logins-withdraw", all: true };
  assert.notEqual((await w.app(approve, delegated))[1], 200);
  assert.equal((await w.status()).approved, false);
  assert.deepEqual(await w.app(approve, owner), [{ ok: true }, 200]);
  w.clock.at += SETTLE_MS;
  assert.equal(await w.starts(w.scout), "starts");
  assert.notEqual((await w.app(withdraw, delegated))[1], 200);
  assert.match((await w.app({ op: "logins-withdraw" }, owner))[0].warning, /Shared approvals remain/);
  assert.equal(await w.starts(w.scout), "starts");
  assert.deepEqual(await w.app(withdraw, owner), [{ ok: true }, 200]);
  assert.equal(await w.starts(w.scout), "loginApproval");
});

test("explicit all through MCP never silently approves one card on an ineligible machine or stale version", async () => {
  const w = await office({ approved: false });
  const owner = { person: false, mcpOwner: true, mcpPerson: true };
  const ask = { op: "logins-approve", version: (await w.status()).version, all: true };
  w.machines.set("mch_nora", KEPT);
  assert.notEqual((await w.app(ask, owner))[1], 200);
  assert.equal((await w.status()).approved, false);
  w.machines.set("mch_nora", ALL);
  w.edit(CARD, NORA);
  assert.notEqual((await w.app(ask, owner))[1], 200);
  assert.equal((await w.status()).approved, false);
  w.sql.exec("UPDATE ws_machines SET row = REPLACE(row, ?, ?) WHERE id = ?", NORA, ADE, "mch_nora");
  assert.notEqual((await w.app({ ...ask, version: (await w.status()).version }, owner))[1], 200);
  assert.equal((await w.status()).approved, false);
});

test("the login request parser accepts only explicit all on approve and withdraw", async () => {
  const { askOfBody } = await import("../src/botRunner/appRoute.js");
  const w = await office({ approved: false });
  const bot = "ledger";
  for (const ask of [{ op: "logins-approve", bot, version: (await w.status()).version }, { op: "logins-withdraw", bot }]) {
    assert.deepEqual(askOfBody({ ...ask, all: true }), { ...ask, all: true });
    for (const extra of [{ all: "true" }, { all: false }, { all: true, unknown: 1 }, { mcpPerson: true }]) {
      assert.equal(askOfBody({ ...ask, ...extra }), null);
    }
  }
  assert.equal(askOfBody({ op: "logins-status", bot, all: true }), null);
});
