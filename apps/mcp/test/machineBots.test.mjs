/**
 * Whose bots may run on a computer (docs/decisions/app-and-console/computers.md): `bots` is `none`, `mine` or
 * `workspace`, set by the computer's own owner and nobody else, the workspace's owner included. A bot's run is
 * governed by `bots` and `when`, never by a chat's rule, and reaches only a runner that takes one.
 *
 * Sabotage record (applied, suite run, named test observed failing, reverted):
 *  1. `admit` skipping the `bots` check → "a bot runs only where its computer's owner lent it".
 *  2. the app route's own-owner check for `bots` dropped, and the object's → "only the computer's own owner changes bots: the workspace's owner is refused".
 *  3. `assign` sending a bot's run to a runner without `botRuns` → "a bot's run goes only to a runner that takes one, and carries kind only then".
 *  4. `admit` trusting `fromOwner` on a bot's run → "a bot's run is its owner's, whatever the caller says".
 */
import assert from "node:assert/strict";
import test from "node:test";
import { handleMachineApp } from "../src/machines/appRoutes.js";
import { botMachineOrder, botOf, machinesForBot } from "../src/workspaceStore/machines.js";
import { serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import { opOf } from "../src/texStore/move.js";
import { FACTS, machineWorld, protocol } from "./machineWorld.mjs";

const NEW = { ...FACTS, whenRule: true, botRuns: true };
const mine = { bot: { ownerId: "user_owner", name: "triage" }, tool: "claude", folder: "@work" };
const theirs = { bot: { ownerId: "user_ade", name: "digest" }, tool: "claude", folder: "@work" };

async function setup(bots = "none", facts = NEW, settings = {}) {
  const w = machineWorld({ workspaceId: "ws_team" });
  const machine = await w.add("mch_1");
  const server = await w.connect(machine, { hello: { facts } });
  w.machines.set("mch_1", { bots, ...settings });
  return { w, machine, server };
}

const botRun = (w, machineId, fields = {}) => {
  const { chat: _chat, fromOwner: _from, askerId: _asker, ...rest } = w.assignment(machineId, { jobId: "bot_triage", folder: "@work", kind: "bot", bot: { ownerId: "user_owner", name: "triage" }, ...fields });
  return rest;
};

test("a bot runs only where its computer's owner lent it", async () => {
  const none = await setup("none");
  assert.deepEqual(none.w.machines.admit("mch_1", mine, true), { code: "botsNotAllowed" });
  assert.deepEqual(none.w.machines.admit("mch_1", theirs, true), { code: "botsNotAllowed" });
  const own = await setup("mine");
  assert.equal(own.w.machines.admit("mch_1", mine, true), null);
  assert.deepEqual(own.w.machines.admit("mch_1", theirs, true), { code: "botsNotAllowed" });
  const all = await setup("workspace");
  assert.equal(all.w.machines.admit("mch_1", mine, true), null);
  assert.equal(all.w.machines.admit("mch_1", theirs, true), null);
  // A bot with no owner, or one that is not an id, is nobody's.
  for (const bot of [{}, { name: "x" }, { ownerId: "" }, { ownerId: "../user_owner" }, { ownerId: ["user_owner"] }, "user_owner", true]) {
    assert.deepEqual(all.w.machines.admit("mch_1", { ...mine, bot }, true), { code: "botsNotAllowed" }, JSON.stringify(bot));
  }
  assert.equal(botOf({ ownerId: "user_owner" }).name, "");
});

test("a bot's run is its owner's, whatever the caller says", async () => {
  const { w } = await setup("mine");
  // Saying `fromOwner`, or naming the owner as the asker, does not make another person's bot the owner's.
  assert.deepEqual(w.machines.admit("mch_1", { ...theirs, fromOwner: true, askerId: "user_owner", chat: "chat_owner" }, true), { code: "botsNotAllowed" });
  assert.deepEqual(await w.call("ws.machine.assign", botRun(w, "mch_1", { bot: { ownerId: "user_ade", name: "digest" }, fromOwner: true, askerId: "user_owner" })), { ok: false, code: "botsNotAllowed" });
  assert.equal(w.machines.liveRuns("mch_1").length, 0);
});

test("no chat's rule governs a bot: a rule can neither let one in nor keep one out", async () => {
  // A chat rule that lets everyone in does not lend the computer to bots.
  const open = await setup("none", NEW, { chats: { bot: { who: "everyone", askFirst: false }, "texts-user_ade": { who: "everyone", askFirst: false } } });
  assert.deepEqual(open.w.machines.admit("mch_1", { ...theirs, chat: "texts-user_ade", askerId: "user_ade" }, true), { code: "botsNotAllowed" });
  // And a computer lent to the workspace's bots asks its owner nothing per run, with no rule at all.
  const lent = await setup("workspace");
  assert.equal(lent.w.machines.admit("mch_1", { ...theirs, chat: "nowhere" }, true), null);
  assert.equal((await lent.w.call("ws.machine.assign", botRun(lent.w, "mch_1", { bot: theirs.bot }))).ok, true);
  assert.deepEqual(lent.w.machines.pendingAsks("mch_1"), []);
});

test("another person's bot counts as other people's work; the owner's own bot as the owner's", async () => {
  const { w } = await setup("workspace", NEW, { limits: { slots: 2, keepOneForOwner: true, othersRunsPerDay: 2 } });
  const first = await w.call("ws.machine.assign", botRun(w, "mch_1", { bot: theirs.bot }));
  assert.equal(first.ok, true);
  assert.equal(w.machines.run(first.runId).fromOwner, false);
  // Never the screen; the network a bot needs; its own subagents only on its owner's own computer.
  assert.deepEqual(first.powers, { computerUse: false, network: true, helpers: false });
  // The kept slot is the owner's: a second bot of somebody else's waits, the owner's own does not.
  assert.deepEqual(w.machines.admit("mch_1", theirs, true), { code: "busy" });
  assert.equal(w.machines.admit("mch_1", mine, true), null);
  const own = await w.call("ws.machine.assign", botRun(w, "mch_1", { runId: undefined, jobId: "bot_own", computerUse: true }));
  assert.equal(own.ok, true);
  assert.equal(w.machines.run(own.runId).fromOwner, true);
  assert.deepEqual(own.powers, { computerUse: false, network: true, helpers: true });
  // Every slot taken: the owner's own bot waits too.
  assert.deepEqual(w.machines.admit("mch_1", mine, true), { code: "busy" });
  // Their runs are counted against other people's daily runs.
  w.machines.end(first.runId, { outcome: "done", wallMs: 1000 });
  w.machines.end(own.runId, { outcome: "done", wallMs: 1000 });
  assert.equal(w.machines.used("mch_1").othersRunsToday, 1);
  const second = await w.call("ws.machine.assign", botRun(w, "mch_1", { bot: theirs.bot, jobId: "bot_2" }));
  assert.equal(second.ok, true);
  w.machines.end(second.runId, { outcome: "done", wallMs: 1000 });
  assert.deepEqual(w.machines.admit("mch_1", theirs, true), { code: "limit_others" });
  assert.equal(w.machines.admit("mch_1", mine, true), null);
});

test("another person's bot never runs on Codex, whose sandbox reads the whole disk; the owner's own may", async () => {
  const { w } = await setup("workspace");
  assert.deepEqual(w.machines.admit("mch_1", { ...theirs, tool: "codex" }, true), { code: "tool" });
  assert.equal(w.machines.admit("mch_1", { ...theirs, tool: "claude" }, true), null);
  assert.equal(w.machines.admit("mch_1", { ...mine, tool: "codex" }, true), null);
  assert.deepEqual(await w.call("ws.machine.assign", botRun(w, "mch_1", { bot: theirs.bot, tool: "codex" })), { ok: false, code: "tool" });
});

test("a bot's run goes only to a runner that takes one, and carries kind only then", async () => {
  for (const facts of [FACTS, { ...FACTS, whenRule: true }, { ...FACTS, botRuns: false }]) {
    const old = await setup("mine", facts);
    assert.deepEqual(old.w.machines.admit("mch_1", mine, true), { code: "runnerTooOld" });
    const sent = old.server.sent.length;
    assert.deepEqual(await old.w.call("ws.machine.assign", botRun(old.w, "mch_1")), { ok: false, code: "runnerTooOld" });
    assert.equal(old.server.sent.length, sent);
    assert.equal(old.w.machines.liveRuns("mch_1").length, 0);
    // An ordinary job to the same runner carries no kind at all.
    assert.equal((await old.w.call("ws.machine.assign", old.w.assignment("mch_1", { kind: "job" }))).ok, true);
    assert.equal("kind" in old.server.last(), false);
  }
  const { w, server } = await setup("mine");
  const answer = await w.call("ws.machine.assign", botRun(w, "mch_1"));
  assert.equal(answer.ok, true);
  const frame = server.last();
  assert.equal(frame.type, "assign");
  assert.equal(frame.kind, "bot");
  assert.equal(frame.fromOwner, true);
  assert.equal(frame.folder, "@work");
  assert.equal(frame.computerUse, false);
  assert.equal(protocol.invalid("ServerMessage", frame), null);
  // A job to a new runner still carries none: absent means job.
  w.machines.end(answer.runId, { outcome: "done", wallMs: 0 });
  assert.equal((await w.call("ws.machine.assign", w.assignment("mch_1"))).ok, true);
  assert.equal("kind" in server.last(), false);
});

test("a bot assignment names its bot, and a kind nobody knows is refused", async () => {
  const { w, server } = await setup("workspace");
  const sent = server.sent.length;
  assert.equal((await w.call("ws.machine.assign", botRun(w, "mch_1", { bot: undefined }))).code, "bad_assign");
  assert.equal((await w.call("ws.machine.assign", botRun(w, "mch_1", { bot: { name: "triage" } }))).code, "bad_assign");
  assert.equal((await w.call("ws.machine.assign", w.assignment("mch_1", { kind: "shell" }))).code, "bad_assign");
  assert.equal(server.sent.length, sent);
});

test("when governs a bot's run: never refuses it, and a mail-only device never takes one", async () => {
  const off = await setup("workspace", NEW, { when: "never" });
  assert.deepEqual(await off.w.call("ws.machine.assign", botRun(off.w, "mch_1")), { ok: false, code: "off" });
  const w = machineWorld();
  await w.add("mch_mail", { mailOnly: true });
  assert.throws(() => w.machines.set("mch_mail", { bots: "workspace" }), (error) => error.code === "bad_setting");
  assert.deepEqual(w.machines.admit("mch_mail", mine, true), { code: "mail_only" });
});

test("the picker lists the machines that would admit a bot now, its owner's own first", async () => {
  const w = machineWorld();
  const add = async (id, ownerId, settings, facts = NEW, online = true) => {
    const machine = await w.add(id, { ownerId });
    if (online) await w.connect(machine, { hello: { facts } });
    w.machines.set(id, settings);
  };
  await add("mch_a", "user_ade", { bots: "workspace" });
  await add("mch_b", "user_owner", { bots: "mine" });
  await add("mch_c", "user_ade", { bots: "mine" });
  await add("mch_d", "user_owner", { bots: "workspace", when: "never" });
  await add("mch_e", "user_owner", { bots: "workspace" }, FACTS);
  await add("mch_f", "user_owner", { bots: "workspace" }, NEW, false);
  await add("mch_g", "user_bola", { bots: "none" });
  const online = (id) => w.sockets.online(id);
  const bot = { ownerId: "user_owner", name: "triage" };

  assert.deepEqual(machinesForBot(w.machines, online, bot), [
    { id: "mch_b", name: "mch_b", ownerId: "user_owner", tool: "claude" },
    { id: "mch_a", name: "mch_a", ownerId: "user_ade", tool: "claude" },
  ]);
  assert.deepEqual(machinesForBot(w.machines, online, bot, { machineId: "any" }).map((m) => m.id), ["mch_b", "mch_a"]);
  assert.deepEqual(machinesForBot(w.machines, online, { ownerId: "user_ade" }).map((m) => m.id), ["mch_a", "mch_c"]);
  // Naming a machine picks it or nothing: never another in its place.
  assert.deepEqual(machinesForBot(w.machines, online, bot, { machineId: "mch_a" }).map((m) => m.id), ["mch_a"]);
  for (const machineId of ["mch_c", "mch_d", "mch_e", "mch_f", "mch_g", "mch_none", "../x"]) assert.deepEqual(machinesForBot(w.machines, online, bot, { machineId }), [], machineId);
  // A tool the machine lacks, or a folder its owner did not allow, picks nothing.
  assert.deepEqual(machinesForBot(w.machines, online, bot, { tool: "claude" }).map((m) => m.id), ["mch_b", "mch_a"]);
  w.machines.set("mch_b", { tools: ["codex"] });
  assert.deepEqual(machinesForBot(w.machines, online, bot).map((m) => [m.id, m.tool]), [["mch_b", "codex"], ["mch_a", "claude"]]);
  assert.deepEqual(machinesForBot(w.machines, online, bot, { tool: "claude" }).map((m) => m.id), ["mch_a"]);
  assert.deepEqual(machinesForBot(w.machines, online, bot, { folder: "/etc" }), []);
  // Nobody's bot picks nothing, and looking takes no slot.
  assert.deepEqual(machinesForBot(w.machines, online, { name: "x" }), []);
  assert.equal(w.machines.liveRuns("mch_a").length, 0);
  // Across the wire, the same answer.
  assert.deepEqual((await w.call("ws.machine.forBot", { bot, machineId: "any" })).machines.map((m) => m.id), ["mch_b", "mch_a"]);
  assert.deepEqual(await w.call("ws.machine.forBot", { bot: null }), { ok: true, machines: [] });

  assert.deepEqual(botMachineOrder([{ id: "b", ownerId: "x" }, { id: "c", ownerId: "me" }, { id: "a", ownerId: "y" }, { id: "a0", ownerId: "me" }], "me").map((row) => row.id), ["a0", "c", "a", "b"]);
});

// The app's routes: who may set what, and what the list shows.

const ORIGIN = "https://mcp.example.test";
const app = (userId, role) => ({ actorClientId: "context_console", actorUserId: userId, scopes: ["context:read", "context:write"], workspaceId: "ws_team", workspaces: [{ workspaceId: "ws_team", slug: "devs", role, kind: "shared" }] });

async function appSetup(facts = NEW) {
  const { w, server } = await setup("none", facts);
  const env = { WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: async (request) => await serveMachineCall({ machines: w.machines, machineSockets: w.sockets }, opOf(request), JSON.parse(await request.text())) }) } };
  const controlPlane = { texMachineChatPeople: async () => null };
  const ask = async (path, body, who) => {
    const response = await handleMachineApp(new Request(`${ORIGIN}${path}`, { method: "POST", body: JSON.stringify(body) }), env, who, { path, controlPlane });
    return (await response.json().catch(() => null));
  };
  const set = (patch, who) => ask("/machines/app/set", { workspaceId: "ws_team", machineId: "mch_1", patch }, who);
  return { w, server, ask, set };
}

test("only the computer's own owner changes bots: the workspace's owner is refused", async () => {
  const { w, set } = await appSetup();
  const boss = app("user_boss", "owner");
  for (const bots of ["workspace", "mine", "none"]) assert.deepEqual(await set({ bots }, boss), { ok: false, code: "not_allowed" });
  // Not hidden among settings the workspace's owner may change: the whole patch is refused, and nothing of it lands.
  assert.deepEqual(await set({ name: "Lent", when: "always", bots: "workspace" }, boss), { ok: false, code: "not_allowed" });
  assert.equal(w.machines.get("mch_1").bots, "none");
  assert.equal(w.machines.get("mch_1").name, "mch_1");
  assert.deepEqual(w.machines.admit("mch_1", theirs, true), { code: "botsNotAllowed" });
  // Another editor does not reach the computer at all.
  assert.deepEqual(await set({ bots: "workspace" }, app("user_editor", "editor")), { ok: false, code: "unknown_machine" });
  // The workspace's owner still runs it: `when` is theirs to narrow.
  assert.equal((await set({ when: "never" }, boss)).machine.when, "never");
  // Its own owner, whatever their role in the workspace.
  const changed = await set({ bots: "workspace", when: "always" }, app("user_owner", "member"));
  assert.equal(changed.ok, true);
  assert.equal(changed.machine.bots, "workspace");
  assert.equal(w.machines.admit("mch_1", theirs, true), null);
  // An unknown value is refused through the app too.
  assert.deepEqual(await set({ bots: "everyone" }, app("user_owner", "member")), { ok: false, code: "bad_setting" });
  assert.deepEqual(await set({ when: "later" }, app("user_owner", "member")), { ok: false, code: "bad_setting" });
});

test("the object refuses a change to bots from anyone it is not told is the owner", async () => {
  const { w } = await appSetup();
  // A caller inside the gateway that forgot to say who is acting, or names somebody else, changes nothing.
  for (const by of [undefined, "user_boss", "", null, ["user_owner"]]) {
    assert.deepEqual(await w.call("ws.machine.set", { id: "mch_1", patch: { bots: "workspace" }, by }), { ok: false, code: "not_allowed" });
  }
  assert.deepEqual(await w.call("ws.machine.set", { id: "mch_nope", patch: { bots: "workspace" }, by: "user_owner" }), { ok: false, code: "unknown_machine" });
  assert.equal(w.machines.get("mch_1").bots, "none");
  assert.equal((await w.call("ws.machine.set", { id: "mch_1", patch: { bots: "mine" }, by: "user_owner" })).machine.bots, "mine");
  // Settings that are not `bots` need no name, as before.
  assert.equal((await w.call("ws.machine.set", { id: "mch_1", patch: { name: "Studio" } })).machine.bots, "mine");
});

test("the list shows whoever runs a computer its when, bots and what its runner can do; nobody else", async () => {
  const fresh = await appSetup();
  await fresh.set({ when: "away", bots: "mine" }, app("user_owner", "editor"));
  for (const who of [app("user_owner", "editor"), app("user_boss", "owner")]) {
    const [seen] = (await fresh.ask("/machines/app/list", { workspaceId: "ws_team" }, who)).machines;
    assert.deepEqual([seen.when, seen.bots, seen.canAway, seen.canBots], ["away", "mine", true, true]);
  }
  const [glimpse] = (await fresh.ask("/machines/app/list", { workspaceId: "ws_team" }, app("user_member", "member"))).machines;
  assert.deepEqual(Object.keys(glimpse).sort(), ["id", "name", "online", "os", "ownerId"]);

  const old = await appSetup(FACTS);
  const [seen] = (await old.ask("/machines/app/list", { workspaceId: "ws_team" }, app("user_owner", "editor"))).machines;
  assert.deepEqual([seen.when, seen.bots, seen.canAway, seen.canBots], ["always", "none", false, false]);
});
