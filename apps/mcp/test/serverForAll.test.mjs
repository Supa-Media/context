/**
 * A server kept for every bot of its workspace (SUPA-316, docs/decisions/app-and-console/server-boxes.md): a colleague's
 * bot runs there with its own person's logins and nobody else's, beside other people's runs, each in its own box. The
 * attacks: a laptop that says the same, a yes meant for the owner's own bots, a colleague's login or approval used for
 * another's bot, and one of two people taking the server back under the other's run.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { dedicatedTo, keptForAll } from "../src/workspaceStore/machineRoom.js";
import { ADES, CLAUDE, KEPT, loginWorld, SITE } from "./loginOutWorld.mjs";

const BOXES = { sizedRuns: true, environments: true, memoryMb: 128 * 1024 };
const ALL = { bots: "workspace", dedicated: true };
const refuses = (run, code) => assert.throws(run, (error) => error.code === code, code);
const VERSION = "a".repeat(64);
const ade = { ownerId: "user_ade", name: "scout" };

/** Nora's server, connected and then kept for every bot here. */
async function server(facts = BOXES) {
  const w = await loginWorld({ facts });
  const set = (patch) => w.machines.set("mch_nora", patch);
  const ask = (bot, more = {}) => w.machines.admit("mch_nora", { bot, tool: "claude", folder: "@work", dedicated: true, logins: true, version: VERSION, environment: "prod", ...more }, true)?.code ?? null;
  return { ...w, set, ask };
}

test("a colleague's bot runs there once that colleague approved it, with the reach the owner's own have", async () => {
  const w = await server();
  assert.equal(w.ask(ade), "botsNotAllowed");
  w.set(ALL);
  assert.equal(w.ask(ade), "loginApproval");
  // Nora's yes to a bot of the same name is not Ade's.
  w.machines.logins.approve("user_nora", "scout", VERSION);
  assert.equal(w.ask(ade), "loginApproval");
  w.machines.logins.approve("user_ade", "scout", VERSION);
  assert.equal(w.ask(ade), null);
  assert.equal(w.ask(ade, { tool: "codex" }), null);
  assert.equal(w.machines.powers("mch_nora", { bot: ade }).helpers, true);
  assert.equal(w.machines.powers("mch_nora", { bot: ade }).computerUse, false);
});

test("a kept server never starts a bot whose approval wasn't asked, as with the logins switch off", async () => {
  const w = await server();
  const unasked = { version: undefined, environment: undefined, logins: undefined, starting: true };
  for (const kept of [KEPT, ALL]) {
    w.set(kept);
    for (const bot of [{ ownerId: "user_nora", name: "scout" }, ...(kept === ALL ? [ade] : [])]) {
      assert.equal(w.ask(bot, unasked), "loginApproval");
      assert.equal(w.ask(bot, { ...unasked, dedicated: undefined }), "loginApproval", "nor one that needs nothing kept");
      // A yes to one version says nothing of a run that names none.
      w.machines.logins.approve(bot.ownerId, bot.name, VERSION);
      assert.equal(w.ask(bot, unasked), "loginApproval");
      assert.equal(w.ask(bot), null);
    }
  }
  // Somebody's own kept laptop is signed in itself, and goes on as before.
  const laptop = await server({});
  laptop.set(KEPT);
  assert.equal(laptop.ask({ ownerId: "user_nora", name: "scout" }, unasked), null);
});

test("a bot held there starts once it is approved, and again after a run", async () => {
  const w = await loginWorld({ facts: BOXES, approved: false });
  // Held: from here on its person is known, so the first look comes before its card and environment are read.
  assert.equal(await w.start(), null);
  assert.equal(w.row().reason, "loginApproval");
  assert.deepEqual(await w.approve(), [{ ok: true }, 200]);
  const first = w.assigns(w.server).at(-1);
  assert.ok(first, "the approval starts it");
  // One more item in the same row, whose person is known.
  await w.deliver();
  await w.frame(w.server, { type: "result", runId: first.runId, outcome: "finished", answer: "", wallMs: 1000 });
  await w.settle();
  assert.notEqual(w.assigns(w.server).at(-1).runId, first.runId);
});

test("a start that says no version is refused by the server itself, whatever the look before it said", async () => {
  const w = await loginWorld({ facts: BOXES });
  const start = (more) => w.callWorkspace(null, "", "ws.machine.assign", { machineId: "mch_nora", kind: "bot", bot: { ownerId: "user_nora", name: "ledger" }, tool: "claude", folder: "@work", dedicated: true, ...more });
  assert.equal((await start({})).code, "loginApproval");
  // Nor can the caller say it is only a look.
  assert.equal((await start({ starting: false })).code, "loginApproval");
});

test("two people's bots, and two environments, run there at once", async () => {
  const w = await server();
  w.set(ALL);
  const assign = await w.start();
  assert.ok(assign, "Nora's own still starts");
  w.machines.logins.approve("user_ade", "scout", VERSION);
  assert.equal(w.ask(ade, { environment: "dev" }), null);
  assert.equal(w.machines.get("mch_nora").loginEnvironment, undefined, "no environment holds the server");
});

test("a run gets its own person's logins there and never the server owner's", async () => {
  const w = await server();
  w.set(ALL);
  const assign = await w.start();
  const mine = await w.out(assign, { address: "https://api.example.org/v1/things", method: "GET" });
  assert.equal(mine.tries[0].headers["x-site-key"], SITE);
  const claude = await w.out(assign);
  assert.equal(claude.tries[0].headers.authorization, `Bearer ${CLAUDE}`);
  // Ade's website is no part of Nora's run, though Ade's bots share the server.
  const theirs = await w.out(assign, { address: "https://api.ades.example/v1/things", method: "GET" });
  assert.ok(theirs.tries.every(({ headers }) => !JSON.stringify(headers).includes(ADES)));
  // A run whose row names Ade gets nothing through Nora's grant: the gateway resolves the grant's own person.
  w.machines.update(assign.runId, { logins: { ...w.machines.run(assign.runId).logins, ownerId: "user_ade" } });
  w.machines.logins.approve("user_ade", "ledger", w.machines.logins.approved("user_nora", "ledger"));
  const swapped = await w.out(assign);
  assert.equal(swapped.state, "refused");
  assert.equal(swapped.tries.length, 0);
});

test("the approval says when the server is somebody else's, and not when it is their own or can't be shared", async () => {
  const w = await server();
  w.notes["bots/nora/ledger/about.md"] = w.notes["bots/nora/ledger/about.md"].replace("runs_on: computer", "runs_on: computer\ncomputer: mch_nora");
  const status = async () => (await w.app({ op: "logins-status" }))[0];
  w.set(ALL);
  assert.equal((await status()).theirServer, undefined, "Nora's own");
  // The same server, were it Ade's.
  const get = w.machines.get;
  w.machines.get = (id) => ({ ...get(id), ownerId: "user_ade" });
  assert.equal((await status()).theirServer, true);
  w.machines.get = (id) => ({ ...get(id), ownerId: "user_ade", bots: "mine" });
  assert.equal((await status()).theirServer, undefined);
});

test("only a server that gives each run its own box can be kept for everyone", async () => {
  for (const facts of [{}, { ...BOXES, sizedRuns: undefined }, { ...BOXES, environments: undefined }]) {
    const w = await server(facts);
    refuses(() => w.set(ALL), "lent");
    assert.equal(w.set({ bots: "workspace" }).dedicated, undefined);
  }
  // One that stops saying so stops at once, whatever its row was marked.
  const w = await server();
  w.set(ALL);
  const row = w.machines.get("mch_nora");
  assert.equal(dedicatedTo(row, "user_ade"), true);
  for (const lost of ["sizedRuns", "environments"]) assert.equal(dedicatedTo({ ...row, facts: { ...row.facts, [lost]: undefined } }, "user_ade"), false);
  assert.equal(keptForAll({ ...row, service: undefined }), false);
});

test("a yes for the owner's own bots is never a yes for everyone's, and a chat never joins them", async () => {
  const w = await server();
  assert.equal(w.set(KEPT).dedicated, true);
  assert.equal(w.set({ bots: "workspace" }).dedicated, undefined);
  assert.equal(w.set({ dedicated: true }).dedicated, true);
  assert.equal(w.set({ name: "Bots" }).dedicated, true, "another setting leaves it");
  assert.equal(w.set({ chats: { chat_team: { who: "everyone" } } }).dedicated, undefined);
  refuses(() => w.set({ dedicated: true }), "lent");
});

test("the server goes back to its owner's own bots only once a colleague's run is over", async () => {
  const w = await server();
  w.set(ALL);
  w.machines.start({ runId: "run_ade", machineId: "mch_nora", jobId: "bot_scout", chat: "bot", fromOwner: true, askerId: "user_ade", part: 1, tool: "claude", deadline: w.clock.at + 1000 });
  refuses(() => w.set({ bots: "mine" }), "in_use");
  assert.equal(w.set({ bots: "none" }).dedicated, undefined, "stopping everyone is always possible");
  refuses(() => w.set(KEPT), "in_use");
  w.machines.end("run_ade", { outcome: "finished" });
  assert.equal(w.set(KEPT).dedicated, true);
  assert.equal(w.ask(ade), "botsNotAllowed");
});
