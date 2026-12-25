/**
 * A computer kept for its owner's own bots (`dedicated`, behind `bots.dedicated-computers`; SUPA-316,
 * docs/decisions/app-and-console/computers.md, "A server only for your bots"). A bot that needs a repository or a saved
 * secret may run there, on the computer's own sign-ins, for two hours. The attacks: a secret on its way to it, a
 * colleague's bot let in, such a run or its longer grant landing on any other computer, and anybody but its owner
 * saying what it is. Every value is synthetic.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { handleMachineApp } from "../src/machines/appRoutes.js";
import { computerNote } from "../src/machines/machineNotes.js";
import { COMPUTER, MINUTE, SECRET, TOKEN, world } from "./botOnMachineWorld.mjs";
import { FACTS, machineWorld } from "./machineWorld.mjs";
import { dedicatedTo } from "../src/workspaceStore/machines.js";
import { serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import { opOf } from "../src/texStore/move.js";

const ON = ["bots.own-computers", "bots.dedicated-computers", "bots.grant-per-run"];
const KEPT = { bots: "mine", dedicated: true };
const NOTE = "---\nnetwork: allowlist\nhosts: [api.example.invalid]\nrepos: [acme/app, acme/site]\n---\n";
const VAULT = [{ id: "v1", meta: { createdBy: "user_nora", runnerNetwork: { environment: "prod", host: "api.example.invalid", header: "Authorization", scheme: "Bearer" }, value: SECRET } }];
const card = (more = {}) => ({ ledger: { path: "bots/nora/ledger/about.md", slug: "ledger", ownerFolder: "nora", props: { ...COMPUTER, environment: "prod", ...more } } });
const secretive = (options = {}) => world({ flags: ON, cards: card(options.card), environmentNote: NOTE, vault: VAULT, ...options });
const reason = (w) => w.row().reason;

test("a bot that needs a repository and a secret runs on its person's kept computer, for two hours, and is sent neither", async () => {
  const w = secretive();
  const server = await w.connect(await w.add("mch_nora", "user_nora", KEPT));
  await w.deliver();
  const [assign] = w.assigns(server);
  assert.ok(assign, JSON.stringify(w.row()));
  assert.equal(assign.kind, "bot");
  assert.equal(assign.deadline, w.clock.at + 120 * MINUTE);
  assert.equal(assign.grant.expiresAt, w.clock.at + 120 * MINUTE);
  const sent = JSON.stringify(server.sent);
  for (const never of [SECRET, "api.example.invalid", "dedicated"]) assert.equal(sent.includes(never), false, never);
  // It is told its repositories, whose sign-in to use, and that something it may count on is not there.
  const words = assign.settings.systemPrompt;
  assert.match(words, /Your repositories: acme\/app, acme\/site\./);
  assert.match(words, /use the sign-in this computer already has/);
  assert.match(words, /saved secrets that Context uses for you in its cloud\. They are not on this computer/);
  // The hour's grant it was checked with is ended; the longer one is the run's, and is ended with it.
  assert.deepEqual(w.calls.minted.map(({ long }) => long === true), [false, true]);
  assert.equal(w.live.size, 1);
  await w.frame(server, { type: "result", runId: assign.runId, outcome: "finished", answer: "Done.", wallMs: 5 });
  assert.equal(w.row(), null);
  assert.equal(w.live.size, 0);
});

test("with either switch off it stays in the cloud, and nothing about it changes", async () => {
  for (const off of ["bots.own-computers", "bots.dedicated-computers"]) {
    const w = secretive({ flags: ON.filter((flag) => flag !== off) });
    const server = await w.connect(await w.add("mch_nora", "user_nora", KEPT));
    await w.deliver();
    assert.equal(w.assigns(server).length, 0, off);
    assert.equal(reason(w), off === "bots.own-computers" ? "notOn" : "needsSecrets");
    assert.equal(w.live.size, 0);
  }
  // A bot that needs nothing runs there as on any computer: an hour, and today's words.
  const w = world({ flags: ["bots.own-computers", "bots.grant-per-run"] });
  const server = await w.connect(await w.add("mch_nora", "user_nora", KEPT));
  await w.deliver();
  assert.equal(w.assigns(server)[0].deadline, w.clock.at + 60 * MINUTE);
  assert.match(w.assigns(server)[0].settings.systemPrompt, /It holds no secrets for you/);
});

test("it never lands on a computer that is not kept for its bots, named or any", async () => {
  // Only a laptop: refused, as ever.
  const laptop = secretive();
  const only = await laptop.connect(await laptop.add("mch_nora", "user_nora"));
  await laptop.deliver();
  assert.equal(laptop.assigns(only).length, 0);
  assert.equal(reason(laptop), "needsSecrets");
  assert.equal(laptop.calls.minted.some(({ long }) => long), false, "no longer grant for a computer that is not kept");
  assert.equal(laptop.live.size, 0);

  // Both there, the laptop first by id: the kept one takes it.
  const both = secretive();
  const a = await both.connect(await both.add("mch_a", "user_nora"));
  const b = await both.connect(await both.add("mch_b", "user_nora", KEPT));
  await both.deliver();
  assert.deepEqual([both.assigns(a).length, both.assigns(b).length], [0, 1]);

  // The kept one away: it waits for it, and never settles for the laptop.
  const away = secretive();
  const near = await away.connect(await away.add("mch_a", "user_nora"));
  await away.add("mch_b", "user_nora", KEPT);
  await away.deliver();
  assert.equal(away.assigns(near).length, 0);
  assert.equal(reason(away), "offline");
  assert.equal(away.live.size, 0);

  // Named, and it is the laptop.
  const named = secretive({ card: { computer: "mch_a" } });
  const there = await named.connect(await named.add("mch_a", "user_nora"));
  await named.connect(await named.add("mch_b", "user_nora", KEPT));
  await named.deliver();
  assert.equal(named.assigns(there).length, 0);
  assert.equal(reason(named), "needsSecrets");
});

test("a kept computer is its own owner's by user id, and nobody else's", () => {
  const row = { ownerId: "user_nora", bots: "mine", dedicated: true, service: true };
  assert.equal(dedicatedTo(row, "user_nora"), true);
  for (const [machine, who] of [[row, "user_ade"], [{ ...row, bots: "workspace" }, "user_nora"], [{ ...row, dedicated: "true" }, "user_nora"], [null, "user_nora"], [{ ...row, ownerId: undefined }, "user_nora"]]) assert.equal(dedicatedTo(machine, who), false);
});

test("a colleague's bot is refused on it, whether it needs a secret or not", async () => {
  for (const needs of [true, false]) {
    const w = world({ flags: ON, cards: card({ computer: "mch_ade", ...(needs ? {} : { environment: undefined }) }), environmentNote: NOTE, vault: VAULT });
    const server = await w.connect(await w.add("mch_ade", "user_ade", KEPT));
    await w.deliver();
    assert.equal(w.assigns(server).length, 0);
    assert.equal(reason(w), "botsNotAllowed");
    assert.equal(w.calls.minted.some(({ long }) => long), false);
  }
});

test("turned off while a start is under way, nothing is sent and both grants are ended", async () => {
  const w = secretive();
  const server = await w.connect(await w.add("mch_nora", "user_nora", KEPT));
  const bind = w.gate.bind;
  w.gate.bind = async (...args) => {
    w.machines.set("mch_nora", { dedicated: false });
    return await bind(...args);
  };
  await w.deliver();
  assert.equal(w.assigns(server).length, 0);
  assert.equal(reason(w), "needsSecrets");
  assert.equal(w.calls.minted.length, 2);
  assert.equal(w.live.size, 0);
  // The same for a bot that needs no secret: the longer grant it was given is for no other computer.
  const plain = world({ flags: ON });
  const other = await plain.connect(await plain.add("mch_nora", "user_nora", KEPT));
  plain.gate.bind = async () => (plain.machines.set("mch_nora", { dedicated: false }), { ok: true });
  await plain.deliver();
  assert.equal(plain.assigns(other).length, 0);
  assert.equal(plain.live.size, 0);
});

test("a run lost with its computer is not done again there once its owner has turned it off", async () => {
  const w = secretive();
  const machine = await w.add("mch_nora", "user_nora", KEPT);
  const server = await w.connect(machine);
  await w.deliver();
  assert.equal(w.assigns(server).length, 1);
  await w.away(server);
  w.machines.set("mch_nora", { dedicated: false });
  const back = await w.connect(machine);
  assert.equal(w.assigns(back).length, 0);
  assert.equal(reason(w), "needsSecrets");
  assert.equal(w.live.size, 0);
});

test("a bot with one grant for all its runs keeps the hour, and a longer one that can't be had costs nothing", async () => {
  const shared = secretive({ flags: ON.filter((flag) => flag !== "bots.grant-per-run") });
  const server = await shared.connect(await shared.add("mch_nora", "user_nora", KEPT));
  await shared.deliver();
  assert.equal(shared.assigns(server)[0].deadline, shared.clock.at + 60 * MINUTE);
  assert.equal(shared.calls.minted.length, 1);
  assert.equal(shared.live.size, 1);

  const w = secretive();
  const mint = w.gate.controlPlane.botRunGrant;
  w.gate.controlPlane.botRunGrant = async (workspaceId, fields) => (fields.long === true ? null : await mint(workspaceId, fields));
  const there = await w.connect(await w.add("mch_nora", "user_nora", KEPT));
  await w.deliver();
  assert.equal(w.assigns(there)[0].grant.token, `${TOKEN}nora.1`);
  assert.equal(w.live.size, 1);
});

test("a vault that can't be read still refuses", async () => {
  const w = secretive({ vaultThrows: true });
  const server = await w.connect(await w.add("mch_nora", "user_nora", KEPT));
  await w.deliver();
  assert.equal(w.assigns(server).length, 0);
  assert.equal(reason(w), "vaultUnread");
});

test("only a computer lent to nobody can be kept, and lending it ends that", async () => {
  const w = machineWorld();
  await w.add("mch_1", { ownerId: "user_owner" });
  const { machines } = w;
  const refuses = (patch, code) => assert.throws(() => machines.set("mch_1", patch), (error) => error.code === code, JSON.stringify(patch));
  refuses({ dedicated: true }, "lent");
  refuses({ bots: "workspace", dedicated: true }, "lent");
  for (const value of ["true", 1, null]) refuses({ bots: "mine", dedicated: value }, "bad_setting");
  assert.equal(machines.set("mch_1", KEPT).dedicated, true);
  assert.equal(machines.set("mch_1", { name: "Studio" }).dedicated, true, "another setting leaves it");
  assert.match(computerNote(machines.get("mch_1")), /\nonly_for_bots: true\n/);
  for (const lent of [{ bots: "workspace" }, { bots: "none" }, { chats: { chat_team: { who: "everyone" } } }, { chats: { chat_team: { who: ["user_ade"] } } }]) {
    machines.set("mch_1", { chats: {}, ...KEPT });
    assert.equal(machines.set("mch_1", lent).dedicated, undefined, JSON.stringify(lent));
  }
  // Taken back, it does not come on again by itself.
  assert.equal(machines.set("mch_1", { chats: {}, bots: "mine" }).dedicated, undefined);
  assert.doesNotMatch(computerNote(machines.get("mch_1")), /only_for_bots/);
});

test("neither a pairing nor the runner's own report makes a computer a kept one", async () => {
  const w = machineWorld();
  const keys = await w.add("mch_1", { ownerId: "user_owner" });
  w.machines.set("mch_1", { bots: "mine" });
  const { publicKey } = w.machines.get("mch_1");
  assert.equal(w.machines.add({ id: "mch_1", ownerId: "user_owner", publicKey, ...KEPT }).dedicated, undefined);
  assert.equal(w.machines.seen("mch_1", { facts: { ...FACTS, dedicated: true }, dedicated: true, status: { ready: true, dedicated: true } }).dedicated, undefined);
  assert.ok(keys);
});

test("only its owner says so, in the app, and only while the switch is on for them", async () => {
  const w = machineWorld({ workspaceId: "ws_team" });
  await w.add("mch_1", { ownerId: "user_owner" });
  w.machines.set("mch_1", { bots: "mine" });
  const env = { WORKSPACE_STORE: { idFromName: (name) => name, get: () => ({ fetch: async (request) => await serveMachineCall({ machines: w.machines, machineSockets: w.sockets }, opOf(request), JSON.parse(await request.text())) }) } };
  const who = (actorUserId, role, flags = ON, actorClientId = "context_console") => ({ actorUserId, actorClientId, flags, scopes: ["context:read", "context:write"], scope: "team", workspaces: [{ workspaceId: "ws_team", role, slug: "team", kind: "shared" }] });
  const set = async (patch, session) => {
    const response = await handleMachineApp(new Request("https://mcp.example.test/machines/app/set", { method: "POST", body: JSON.stringify({ workspaceId: "ws_team", machineId: "mch_1", patch }) }), env, session, { path: "/machines/app/set", controlPlane: {}, syncNotes: async () => {} });
    return await response.json();
  };
  assert.equal((await set({ dedicated: true }, who("user_boss", "owner"))).code, "not_allowed");
  assert.equal((await set({ dedicated: true }, who("user_editor", "editor"))).code, "unknown_machine");
  assert.equal((await set({ dedicated: true }, who("user_owner", "member", ["bots.own-computers"]))).code, "notOn");
  assert.equal((await set({ dedicated: true }, who("user_owner", "member", ON, "context_bot_runner_ledger"))).error, "forbidden");
  assert.equal(w.machines.get("mch_1").dedicated, undefined);
  assert.equal((await set({ dedicated: true }, who("user_owner", "member"))).machine.dedicated, true);
  // Off needs no switch, and still only its owner.
  assert.equal((await set({ dedicated: false }, who("user_boss", "owner", []))).code, "not_allowed");
  assert.equal((await set({ dedicated: false }, who("user_owner", "member", []))).machine.dedicated, undefined);
  // The object asks who is acting too.
  for (const by of [undefined, "user_boss"]) assert.equal((await w.call("ws.machine.set", { id: "mch_1", patch: { dedicated: true }, by })).code, "not_allowed");
});
