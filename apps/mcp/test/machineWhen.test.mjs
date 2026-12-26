/**
 * "When can bots use this computer?" (docs/decisions/app-and-console/computers.md): a machine's `when` is `never`,
 * `away` or `always`. The workspace object refuses `never` for everybody; `away` is the runner's to know, so it is
 * sent only to a runner that says it enforces it, and reads as `never` for one that can't; the owner's own ask is
 * held back by `never` alone.
 *
 * Sabotage record (applied, suite run, named test observed failing, reverted):
 *  1. `admit` not refusing `never` → "never stops everything, the owner's own ask included".
 *  2. `admit` letting `away` through for a runner without `whenRule` → "away on a runner that can't tell reads as never for others and for bots, not for the owner's own ask".
 *  3. `rulesOf` sending `when` to every runner → "the rules frame carries when only for a runner that enforces it".
 *  4. `set` skipping the word check → "when and bots are settings, and an unknown value is refused".
 */
import assert from "node:assert/strict";
import test from "node:test";
import { rulesOf } from "../src/workspaceStore/machines.js";
import { FACTS, machineWorld, protocol } from "./machineWorld.mjs";

const NEW = { ...FACTS, whenRule: true, botRuns: true };
const OTHERS = { "texts-user_ade": { who: "everyone", askFirst: false } };
const owner = { chat: "chat_owner", fromOwner: true, askerId: "user_owner", tool: "claude", folder: "/srv/code" };
const other = { chat: "texts-user_ade", fromOwner: false, askerId: "user_ade", tool: "claude", folder: "/srv/code" };
const bot = { bot: { ownerId: "user_owner", name: "triage" }, tool: "claude", folder: "@work" };

async function setup(facts = NEW, settings = {}) {
  const w = machineWorld();
  const machine = await w.add("mch_1", { chats: OTHERS });
  const server = await w.connect(machine, { hello: { facts } });
  w.machines.set("mch_1", { bots: "mine", ...settings });
  return { w, machine, server };
}

test("a machine saved before these settings reads as always and none", async () => {
  const w = machineWorld();
  const machine = await w.add("mch_1");
  assert.equal(w.machines.get("mch_1").when, "always");
  assert.equal(w.machines.get("mch_1").bots, "none");
  // A row written before the fields existed: the stored JSON has neither.
  const { when: _when, bots: _bots, ...old } = w.machines.get("mch_1");
  w.sql.exec("UPDATE ws_machines SET row = ? WHERE id = ?", JSON.stringify(old), "mch_1");
  assert.equal(JSON.parse(w.sql.exec("SELECT row FROM ws_machines WHERE id = ?", "mch_1").toArray()[0].row).when, undefined);
  assert.deepEqual([w.machines.get("mch_1").when, w.machines.get("mch_1").bots], ["always", "none"]);
  assert.deepEqual([w.machines.list()[0].when, w.machines.list()[0].bots], ["always", "none"]);
  // Anything else stored there reads as the default too, never as a wider setting.
  w.sql.exec("UPDATE ws_machines SET row = ? WHERE id = ?", JSON.stringify({ ...old, when: "whenever", bots: "all" }), "mch_1");
  assert.deepEqual([w.machines.get("mch_1").when, w.machines.get("mch_1").bots], ["always", "none"]);
  // What the runner reports next keeps them, and so does a setting.
  w.sql.exec("UPDATE ws_machines SET row = ? WHERE id = ?", JSON.stringify(old), "mch_1");
  await w.connect(machine);
  assert.equal(w.machines.admit("mch_1", owner, true), null);
  assert.deepEqual(w.machines.admit("mch_1", bot, true), { code: "botsNotAllowed" });
});

test("when and bots are settings, and an unknown value is refused", async () => {
  const w = machineWorld();
  await w.add("mch_1");
  for (const when of ["never", "away", "always"]) assert.equal(w.machines.set("mch_1", { when }).when, when);
  for (const bots of ["mine", "workspace", "none"]) assert.equal(w.machines.set("mch_1", { bots }).bots, bots);
  w.machines.set("mch_1", { when: "away", bots: "mine" });
  for (const patch of [{ when: "sometimes" }, { when: null }, { when: true }, { when: ["always"] }, { bots: "everyone" }, { bots: "" }, { bots: 1 }, { when: "toString" }, { bots: "constructor" }]) {
    assert.throws(() => w.machines.set("mch_1", patch), (error) => error.code === "bad_setting", JSON.stringify(patch));
  }
  // A refused value changed nothing, and another setting keeps both.
  assert.deepEqual([w.machines.get("mch_1").when, w.machines.get("mch_1").bots], ["away", "mine"]);
  w.machines.set("mch_1", { name: "Studio" });
  assert.deepEqual([w.machines.get("mch_1").when, w.machines.get("mch_1").bots], ["away", "mine"]);
});

test("a pairing never brings when or bots: adding a machine again changes neither", async () => {
  const w = machineWorld();
  const machine = await w.add("mch_1", { bots: "workspace", when: "never" });
  assert.deepEqual([w.machines.get("mch_1").when, w.machines.get("mch_1").bots], ["always", "none"]);
  w.machines.set("mch_1", { when: "away", bots: "mine" });
  await w.call("ws.machine.add", { machine: { id: "mch_1", ownerId: "user_owner", publicKey: machine.keys.publicKey, bots: "workspace", when: "always", service: true } });
  assert.deepEqual([w.machines.get("mch_1").when, w.machines.get("mch_1").bots], ["away", "mine"]);
});

test("never stops everything, the owner's own ask included", async () => {
  const { w } = await setup(NEW, { when: "never" });
  for (const ask of [owner, other, bot]) assert.deepEqual(w.machines.admit("mch_1", ask, true), { code: "off" });
  assert.deepEqual(await w.call("ws.machine.assign", w.assignment("mch_1")), { ok: false, code: "off" });
  // A person the owner did not let in learns nothing about it: the chat's rule answers first.
  assert.deepEqual(w.machines.admit("mch_1", { ...other, chat: "texts-user_eve", askerId: "user_eve" }, true), { code: "rule" });
});

test("never asks the owner nothing: no Ask me first for a computer that is off", async () => {
  const { w } = await setup(NEW, { when: "never", chats: { "texts-user_ade": { who: "everyone" } } });
  assert.deepEqual(await w.call("ws.machine.assign", w.assignment("mch_1", other)), { ok: false, code: "off" });
  assert.deepEqual(w.machines.pendingAsks("mch_1"), []);
});

test("always lets the owner, others and the owner's bot through", async () => {
  const { w } = await setup(NEW, { when: "always" });
  for (const ask of [owner, other, bot]) assert.equal(w.machines.admit("mch_1", ask, true), null);
});

test("away on a runner that enforces it is the runner's to decide: the gateway lets all three through", async () => {
  const { w } = await setup(NEW, { when: "away" });
  for (const ask of [owner, other, bot]) assert.equal(w.machines.admit("mch_1", ask, true), null);
});

test("away on a runner that can't tell reads as never for others and for bots, not for the owner's own ask", async () => {
  for (const facts of [FACTS, { ...FACTS, botRuns: true }, { ...FACTS, whenRule: false, botRuns: true }]) {
    const { w } = await setup(facts, { when: "away" });
    assert.equal(w.machines.admit("mch_1", owner, true), null);
    assert.deepEqual(w.machines.admit("mch_1", other, true), { code: "off" });
    // The owner's own bot is not the owner's own ask.
    assert.deepEqual(w.machines.admit("mch_1", bot, true), { code: "off" });
    // Nor is a bot whose caller says it is.
    assert.deepEqual(w.machines.admit("mch_1", { ...bot, fromOwner: true }, true), { code: "off" });
  }
});

test("the rules frame carries when only for a runner that enforces it", async () => {
  const old = await setup(FACTS, { when: "away" });
  assert.equal("when" in rulesOf(old.w.machines.get("mch_1")), false);
  old.w.sockets.rulesChanged("mch_1");
  assert.equal(old.server.last().type, "rules");
  assert.equal("when" in old.server.last().rules, false);
  // What an old runner is sent is what it was sent before: nothing it does not know.
  assert.deepEqual(Object.keys(old.server.last().rules).sort(), ["computerUse", "folders", "limits", "tools"]);

  const fresh = await setup(NEW);
  assert.equal(fresh.server.sent.find((frame) => frame.type === "welcome").rules.when, "always");
  assert.equal((await fresh.w.call("ws.machine.set", { id: "mch_1", patch: { when: "away" } })).ok, true);
  assert.equal(fresh.server.last().rules.when, "away");
  assert.equal(protocol.invalid("ServerMessage", fresh.server.last()), null);
  assert.match(protocol.invalid("ServerMessage", { type: "rules", rules: { ...fresh.server.last().rules, when: "sometimes" } }), /when/);
});

test("the runner's own refusal, inUse, ends the run and tells the job", async () => {
  const { w, server } = await setup(NEW, { when: "away" });
  const assigned = await w.call("ws.machine.assign", w.assignment("mch_1", other));
  assert.equal(assigned.ok, true);
  await w.frame(server, { type: "refuse", runId: assigned.runId, code: "inUse" });
  assert.equal(server.closed, null);
  assert.equal(w.machines.run(assigned.runId).state, "ended");
  assert.equal(w.machines.run(assigned.runId).result.refused, "inUse");
  assert.equal(w.machines.liveRuns("mch_1").length, 0);
});
