/**
 * `tex_bot { op: "runners" }` (`src/botRunner/botRunners.js`, `src/workspaceStore/machineRunners.js`, SUPA-367,
 * docs/decisions/app-and-console/runners.md): where a bot on Tex can run its threads and what each place can do. The
 * attacks: another person's bot, another bot's run, a computer nobody lent, and a read that failed passing for "none".
 * Every value is synthetic.
 *
 * Sabotage record (Dec 24 2026): with the unlent check, "any means my own", the only-my-computers filter, the unread
 * error, the least-busy order, the box's closed gate or its card's tools taken out, one test each here fails.
 * (Dec 25 2026): the same with a login counted on a computer that isn't kept, one whose runner can't pass requests on, for
 * a tool that isn't installed or that only a colleague has a login for, or with the person's approval not asked about.
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import nodeRunner from "../../../packages/shared/src/texContract/nodeRunner.cjs";
import { forgetPlaces } from "../src/botRunner/texBotCard.js";
import { restEnvironmentAccount, saveEnvironmentClaude, saveEnvironmentCodex } from "../src/botRunner/environmentSignIns.js";
import { texBotAction } from "../src/tools/texBot.js";
import { healthView } from "../src/workspaceStore/machineHealth.js";
import { machinesForBot } from "../src/workspaceStore/machines.js";
import { FACTS, machineWorld } from "./machineWorld.mjs";
import { ANYONE, card, KIM, logged, NORA, runOf, sessionOf, world, WS } from "./texBotWorld.mjs";

const NODE_FACTS = { ...FACTS, whenRule: true, botRuns: true, turnRuns: true, helperRuns: true, messageAcks: true, runChecks: true };
const TOKEN = `synthetic-${"x".repeat(40)}`;
function jwt(label) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part({ exp: Math.floor(Date.now() / 1000) + 86400, label })}.synthetic-signature`;
}
const CODEX = ({ access_token: jwt("codex"), refresh_token: "rt-codex-" + "f".repeat(30), account_id: "acct-codex" });
const ENV = { WORKSPACE_STORE: {}, BOT_RUNNER: { fetch: async () => new Response(null, { status: 404 }) } };
const environmentNote = (lines = "network: allowlist\nrepos: [acme/site]") => `---\n${lines}\n---\n\n`;
beforeEach(forgetPlaces);

/** Nora's bot, its environment, and the workspace's computers, each `{ ownerId, patch, facts, online }`. */
async function setup({ lines = {}, environment = null, computers = {}, signedIn = false } = {}) {
  const w = await world({ notes: { "bots/nora/ledger/about.md": card({ ...(lines.runs_on === "computer" ? {} : { harness: "pi" }), ...(environment ? { environment: "web" } : {}), ...lines }), ...(environment ? { "bots/nora/environments/web.md": environment } : {}) } });
  const m = machineWorld({ workspaceId: WS });
  for (const [id, { ownerId = NORA, patch = { bots: "mine" }, facts = NODE_FACTS, online = true }] of Object.entries(computers)) {
    const machine = await m.add(id, { ownerId });
    if (online) await m.connect(machine, { hello: { facts } });
    else m.machines.seen(id, { facts });
    m.machines.set(id, patch);
  }
  const asked = [];
  const deps = { listVault: async () => [], callWorkspace: async (_env, workspaceId, op, fields) => (asked.push([workspaceId, op, fields]), await m.call(op, fields)) };
  const ask = async (session = runOf("ledger"), more = {}, name = "@nora") => await texBotAction(w.as(session, name), session, { op: "runners", bot: "ledger" }, { env: ENV, controlPlane: {}, ...more.door }, { ...deps, ...more.deps });
  if (signedIn) assert.equal((await saveEnvironmentClaude(w.as(sessionOf()), "web", TOKEN)).ok, true);
  return { w, m, asked, deps, ask, runners: async (...args) => (await ask(...args)).structuredContent.runners };
}
const byId = (runners) => Object.fromEntries(runners.map((runner) => [runner.id, runner]));
const COMPUTER = { runs_on: "computer" };

test("a bot's environment says its tools, network, repositories, box and who pays", async () => {
  const s = await setup({ environment: environmentNote(), signedIn: true, lines: { helper_limit: "9" } });
  const { answer, lines } = await logged(() => s.ask());
  const [box] = answer.structuredContent.runners;
  assert.deepEqual(box, {
    id: "environment", place: "environment", computer: null, name: "web", engines: ["claude-code"], machine: true, internet: "listed", repos: ["acme/site"],
    pays: "environment", memoryMb: 8192, resumes: true, online: true, room: null, freeMb: null, closed: null,
  });
  // What it says is what the contract reads, and nothing of the sign-in goes with it.
  assert.deepEqual(nodeRunner.runnersOf(answer.structuredContent.runners), answer.structuredContent.runners);
  assert.ok(!JSON.stringify([answer, lines]).includes(TOKEN));
  assert.deepEqual(s.asked, [], "a bot in the cloud asks after no computer");
});

test("an environment with no sign-in has no tool, one resting is closed for now, and one that is gone for good", async () => {
  assert.deepEqual((await (await setup({ environment: environmentNote() })).runners())[0].engines, []);
  const resting = await setup({ environment: environmentNote(), signedIn: true });
  assert.equal((await restEnvironmentAccount(resting.w.as(sessionOf()), "web", "claude-code", "account-1")).ok, true);
  assert.deepEqual((await resting.runners()).map(({ engines, closed }) => [engines, closed]), [[["claude-code"], "plan_limit"]]);
  const gone = await setup({ lines: { environment: "web" } });
  assert.equal((await gone.runners())[0].closed, "badEnvironment");
  assert.ok(nodeRunner.LASTING.includes("badEnvironment") && !nodeRunner.LASTING.includes("plan_limit"));
  // No environment: the whole internet, and repositories that are GitHub's to say, not none.
  const [open] = await (await setup()).runners();
  assert.deepEqual([open.internet, open.repos], ["full", null]);
});

test("a bot's box is closed to Tex for any card but one on Tex with our own models, and names only the tools its card gives it", async () => {
  const box = async (lines, over = {}) => byId(await (await setup({ lines, environment: environmentNote(), signedIn: true })).runners(runOf("ledger", over))).environment;
  assert.equal((await box({})).closed, null);
  for (const lines of [{ harness: "claude-code" }, { harness: "codex", billing: "subscription" }, COMPUTER, { only_my_computers: "on" }]) assert.equal((await box(lines)).closed, "off", JSON.stringify(lines));
  // Our cloud's box is for our own bots: anyone else's helpers run on a computer of their own.
  assert.equal((await box({}, { workspaces: ANYONE })).closed, "off");
  // Codex signed in beside Claude Code: named only where the card falls back to it.
  const both = async (lines) => {
    const s = await setup({ lines, environment: environmentNote(), signedIn: true });
    const facts = s.w.as(sessionOf());
    assert.equal((await saveEnvironmentCodex(facts, "web", CODEX)).ok, true);
    return (await s.runners())[0].engines;
  };
  assert.deepEqual(await both({}), ["claude-code"]);
  assert.deepEqual(await both({ fallbacks: "[codex]" }), ["claude-code", "codex"]);
});

test("a computer says what its runner reported: tools signed in, memory, room, and whether it is there", async () => {
  const both = [{ name: "claude", installed: true, signedIn: true }, { name: "codex", installed: true, signedIn: false }];
  const s = await setup({ lines: COMPUTER, computers: { mac_a: { facts: { ...NODE_FACTS, memoryMb: 32_768, tools: both }, patch: { bots: "mine", limits: { slots: 3 } } }, mac_b: { online: false } } });
  const found = byId(await s.runners());
  assert.deepEqual(found["computer:mac_a"], {
    id: "computer:mac_a", place: "computer", computer: "mac_a", name: "mac_a", engines: ["claude-code"], machine: true, internet: "full", repos: null,
    pays: "computer", memoryMb: 32_768, resumes: true, online: true, room: 3, freeMb: null, closed: null, load: null, freeDiskMb: null,
    health: healthView(null, { online: true, now: s.m.now() }),
  });
  assert.deepEqual([found["computer:mac_b"].online, found["computer:mac_b"].closed], [false, null]);
  assert.deepEqual(Object.keys(found), ["computer:mac_a", "computer:mac_b", "environment"]);
  // A run there takes a slot.
  const { chat: _chat, fromOwner: _from, askerId: _asker, ...run } = s.m.assignment("mac_a", { kind: "bot", jobId: "bot_x", folder: "@work", bot: { ownerId: NORA, name: "scout" } });
  assert.equal((await s.m.call("ws.machine.assign", run)).ok, true);
  assert.equal(byId(await s.runners())["computer:mac_a"].room, 2);
});

test("a computer that can take no helper says so: switched off, too old, or barred by the bot's secrets", async () => {
  const s = await setup({ lines: COMPUTER, computers: { off: { patch: { bots: "mine", when: "never" } }, old: { facts: { ...NODE_FACTS, helperRuns: false } }, gone: { online: false, patch: { bots: "mine", when: "never" } } } });
  const found = byId(await s.runners());
  assert.deepEqual(["off", "old", "gone"].map((id) => found[`computer:${id}`].closed), ["off", "runnerTooOld", "off"]);
  for (const id of ["off", "old"]) assert.ok(nodeRunner.LASTING.includes(found[`computer:${id}`].closed));
  const secret = await setup({ lines: COMPUTER, environment: environmentNote(), computers: { mac_a: {} } });
  assert.equal(byId(await secret.runners())["computer:mac_a"].closed, "needsSecrets");
});

test("a bot that needs secrets is offered only a computer kept for its person's bots, and never hears which that is", async () => {
  const kept = { patch: { bots: "mine", dedicated: true } };
  const s = await setup({ lines: COMPUTER, environment: environmentNote(), computers: { mac_a: {}, srv: kept } });
  const closed = async () => Object.fromEntries((await s.runners()).filter(({ place }) => place === "computer").map((runner) => [runner.computer, runner.closed]));
  // As every bot there, it waits for its person's yes (the next test).
  assert.deepEqual(await closed(), { mac_a: "needsSecrets", srv: "loginApproval" });
  s.m.machines.logins.approve(NORA, "ledger", s.asked.at(-1)[2].version);
  assert.deepEqual(await closed(), { mac_a: "needsSecrets", srv: null });
  for (const runner of await s.runners()) assert.ok(!("dedicated" in runner) && !("mine" in runner));
  // An environment that is gone or broken closes it as it closes every other.
  const gone = await setup({ lines: { ...COMPUTER, environment: "web" }, computers: { srv: kept } });
  assert.equal(byId(await gone.runners())["computer:srv"].closed, "badEnvironment");
});

test("a server nothing is signed in on is offered for the tools its person's environment has a login for, once they approved the bot", async () => {
  const tools = [{ name: "claude", installed: true, signedIn: false }, { name: "codex", installed: true, signedIn: false }];
  const server = { ...NODE_FACTS, tools, loginForwarder: true, sizedRuns: true, memoryMb: 65_536 };
  const kept = { bots: "mine", dedicated: true };
  const key = (createdBy, host, header) => ({ meta: { createdBy, runnerNetwork: { environment: "web", host, header, scheme: "" } } });
  const s = await setup({
    lines: COMPUTER,
    environment: environmentNote(),
    computers: { srv: { patch: kept, facts: server }, old: { patch: kept, facts: { ...server, loginForwarder: false } }, bare: { patch: kept, facts: { ...server, tools: [{ ...tools[0], installed: false }] } }, mac: { facts: server }, kept_mac: { patch: kept, facts: { ...server, os: "macos" } } },
  });
  // Nora's key for Claude, and Kim's for OpenAI in an environment of the same name.
  s.deps.listVault = async () => [key(NORA, "api.anthropic.com", "x-api-key"), key(KIM, "api.openai.com", "Authorization")];
  const said = async () => Object.fromEntries((await s.runners()).filter(({ place }) => place === "computer").map(({ computer, engines, closed }) => [computer, [engines, closed]]));
  // Not approved, a start there is refused, so it is closed here. It is no lasting reason: the thread waits for the yes.
  assert.deepEqual((await said()).srv, [["claude-code"], "loginApproval"]);
  assert.ok(!nodeRunner.LASTING.includes("loginApproval"));
  const { version } = s.asked.at(-1)[2];
  s.m.machines.logins.approve(NORA, "ledger", version);
  // Only the tool Nora has a login for, only where the runner passes requests on, and only on a computer kept for her bots.
  assert.deepEqual(await said(), { srv: [["claude-code"], null], old: [[], "runnerTooOld"], bare: [[], null], mac: [[], "needsSecrets"], kept_mac: [[], "needsSecrets"] });
  // Names of tools alone went to the object, and no host or login came back.
  assert.deepEqual(s.asked.at(-1)[2].loginTools, ["claude"]);
  assert.ok(!JSON.stringify(await s.runners()).includes("anthropic"));
});

test("a computer nobody lent to the bot is not there, and a colleague's only when the card names it", async () => {
  const computers = { mine: {}, unlent: { patch: { bots: "none" } }, kims: { ownerId: KIM, patch: { bots: "workspace" } }, kims_own: { ownerId: KIM, patch: { bots: "mine" } } };
  const ids = async (lines) => (await (await setup({ lines: { ...COMPUTER, ...lines }, computers })).runners()).map(({ id }) => id);
  assert.deepEqual(await ids({}), ["computer:mine", "environment"]);
  assert.deepEqual(await ids({ computer: "kims" }), ["computer:kims", "environment"]);
  for (const computer of ["unlent", "kims_own", "nobody"]) assert.deepEqual(await ids({ computer }), ["environment"], computer);
  assert.deepEqual(await ids({ computer: "kims", only_my_computers: "on" }), ["environment"]);
  // A bot on Tex with our own models is offered the computers its card names for helpers, held to the same rules.
  const tex = { runs_on: null, harness: "pi" };
  assert.deepEqual(await ids(tex), ["environment"]);
  assert.deepEqual(await ids({ ...tex, computer: "any" }), ["computer:mine", "environment"]);
  for (const computer of ["unlent", "kims_own", "nobody"]) assert.deepEqual(await ids({ ...tex, computer }), ["environment"], computer);
  // A stranger's computer runs their bots on Claude Code alone.
  const kims = await setup({ lines: { ...COMPUTER, computer: "kims" }, computers: { kims: { ownerId: KIM, patch: { bots: "workspace" }, facts: { ...NODE_FACTS, tools: ["claude", "codex"].map((name) => ({ name, installed: true, signedIn: true })) } } } });
  const [theirs] = await kims.runners();
  assert.deepEqual(theirs.engines, ["claude-code"]);
  assert.equal("mine" in theirs, false);
});

test("only the bot's person and its own run may ask", async () => {
  const s = await setup({ lines: COMPUTER, computers: { mac_a: {} } });
  assert.equal((await s.runners(sessionOf())).length, 2);
  for (const session of [runOf("money"), runOf("ledger", { helper: { name: "Helper" } }), sessionOf({ texChatId: "chat1" }), sessionOf({ actorClientId: "context_console" })]) {
    const refused = await s.ask(session);
    assert.deepEqual([refused.isError, refused.structuredContent], [true, undefined]);
  }
  const kim = sessionOf({ actorUserId: KIM });
  assert.equal((await s.ask(kim, {}, "@kim")).structuredContent.why, "no such bot");
});

test("what couldn't be read is an error, never a shorter list", async () => {
  const s = await setup({ lines: COMPUTER, environment: environmentNote("network: full"), computers: { mac_a: {} } });
  const fails = async () => { throw new Error("busy"); };
  for (const deps of [{ callWorkspace: fails }, { callWorkspace: async () => null }, { listVault: fails }]) {
    const refused = await s.ask(undefined, { deps });
    assert.deepEqual([refused.isError, refused.structuredContent], [true, { why: "unread" }]);
  }
  assert.equal((await s.ask(undefined, { door: { env: null } })).isError, true);
});

test("five of a bot's runs land on five computers, though the first has room for all of them", async () => {
  const ids = ["mac_1", "mac_2", "mac_3", "mac_4", "mac_5"];
  const s = await setup({ lines: COMPUTER, computers: Object.fromEntries(ids.map((id) => [id, { patch: { bots: "mine", limits: { slots: 5 } } }])) });
  const bot = { ownerId: NORA, name: "ledger" };
  const went = [];
  for (let n = 0; n < 5; n += 1) {
    const [{ id }] = machinesForBot(s.m.machines, (each) => s.m.sockets.online(each), bot, { tool: "claude" });
    const { chat: _chat, fromOwner: _from, askerId: _asker, ...run } = s.m.assignment(id, { kind: "helper", jobId: `thread_${n}`, runnerJobId: `helper_${n}`, part: 1, folder: "@work", bot });
    assert.equal((await s.m.call("ws.machine.assign", run)).ok, true);
    went.push(id);
  }
  assert.deepEqual([...went].sort(), ids);
});

/** The health readings on the one `tex_bot_runners` line, as someone reading the log sees them. */
const loggedHealth = (lines) => lines.map((line) => JSON.parse(line)).find(({ event }) => event === "tex_bot_runners").runners[0].health;

test("a computer's health readings carry units and times, and missing or stale readings are not healthy", async () => {
  const s = await setup({ lines: COMPUTER, computers: { mac_a: {} } });
  const now = s.m.now();
  s.m.machines.seen("mac_a", {
    status: {
      ready: true,
      busy: 0,
      freeMemoryMb: 4200,
      health: {
        sampledAtMs: now,
        receivedAtMs: now,
        sampleIntervalMs: 30_000,
        cpuPercent: 12.5,
        memory: { totalMiB: 8192, availableMiB: 4200, usedPercent: 48.73 },
        rootDisk: { totalMiB: 51200, availableMiB: null, usedPercent: null },
        processes: [{ pid: 4242, name: "node", cpuPercent: 8.25, rssMiB: 512 }],
      },
    },
  });
  const { answer, lines } = await logged(() => s.ask());
  const fresh = byId(answer.structuredContent.runners)["computer:mac_a"].health;
  const said = loggedHealth(lines);
  assert.deepEqual(said, { state: "fresh", sampledAtMs: now, receivedAtMs: now, cpuPercent: 12.5, memory: { totalMiB: 8192, availableMiB: 4200, usedPercent: 48.73 }, rootDisk: { totalMiB: 51200, availableMiB: null, usedPercent: null }, processes: 1 });
  assert.equal(fresh.state, "fresh");
  assert.equal(fresh.units.processRss, "MiB");
  assert.deepEqual(fresh.cpu, { available: true, percent: 12.5 });
  assert.equal(fresh.memory.usedPercent, 48.73);
  assert.equal(fresh.rootDisk.availableMiB, null);
  assert.equal(fresh.rootDisk.available, true);
  assert.equal(fresh.processes.items[0].rssMiB, 512);
  s.m.clock.at += 90_001;
  const later = await logged(() => s.ask());
  const stale = byId(later.answer.structuredContent.runners)["computer:mac_a"].health;
  assert.equal(stale.state, "stale");
  assert.equal(stale.cpu.percent, null);
  const old = loggedHealth(later.lines);
  assert.deepEqual([old.state, old.sampledAtMs, old.cpuPercent, old.memory.usedPercent, old.processes], ["stale", now, null, null, null], "an old reading is never logged as a current one");
  assert.ok(![...lines, ...later.lines].join("\n").includes("4242"), "no process is named in the log");
});

test("a computer that never sent health readings logs none", async () => {
  const s = await setup({ lines: COMPUTER, computers: { mac_a: {} } });
  const { lines } = await logged(() => s.ask());
  assert.equal(loggedHealth(lines), null);
});
