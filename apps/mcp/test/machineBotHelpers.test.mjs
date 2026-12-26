/**
 * A bot's own helper on a computer, asked for with that bot's run grant (`src/machines/botHelpers.js`, SUPA-367,
 * docs/decisions/app-and-console/node-runs.md). The attacks: another person's bot, a bot of another workspace, a
 * helper's own grant, another bot of the same person, the person's texts, and a computer nobody lent; none may start,
 * read, tell or end anything, or learn that a computer or a run is there. Every end names the helper's own grant.
 *
 * Every value is synthetic.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { beforeEach, test } from "node:test";

import { readForLogins } from "../src/botRunner/computerLogins.js";
import { forgetPlaces } from "../src/botRunner/texBotCard.js";
import { sha256Hex } from "../src/controlPlane.js";
import { attachTurnTools } from "../src/machines/turnTools.js";
import { handleMachineJob } from "../src/machines/jobRoutes.js";
import { opOf } from "../src/texStore/move.js";
import { readNoteForGateway } from "../src/tools/dispatch.js";
import { serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import { FACTS, machineWorld, protocol } from "./machineWorld.mjs";
import { ANYONE, card, KIM, NORA, runOf, sessionOf, world, WS } from "./texBotWorld.mjs";

const ORIGIN = "https://mcp.example.test";
const NODE_FACTS = { ...FACTS, whenRule: true, botRuns: true, turnRuns: true, helperRuns: true, messageAcks: true, runChecks: true };
const NO_RUN = `run_${"0".repeat(24)}`;
const onComputer = (lines = {}) => card({ runs_on: "computer", ...lines });
const bot = (name = "ledger", over = {}) => runOf(name, { workspaces: ANYONE, ...over });
const texts = (over = {}) => sessionOf({ workspaces: ANYONE, ...over });
beforeEach(forgetPlaces);

/** Nora's Mac, lent to her own bots, and Kim's, lent to nobody unless `kim` says otherwise. */
/** What Nora is asked to approve for one of her bots, and her yes to it: a computer kept for them takes none without. */
const wordsOf = async (s, name) => await readForLogins({ path: `bots/nora/${name}/about.md` }, { store: s.notesWorld.as(bot(name)), session: bot(name), env: s.env, readNote: readNoteForGateway });
async function approve(s, ...names) {
  for (const name of names) assert.equal(s.w.machines.logins.approve(NORA, name, (await wordsOf(s, name)).version), true);
  return s;
}

async function setup({ notes = {}, mac = { bots: "mine" }, kim = {}, facts = NODE_FACTS, given = null } = {}) {
  const notesWorld = await world({ notes: { "bots/nora/ledger/about.md": onComputer(), "bots/nora/scout/about.md": onComputer({ name: "scout", holder: "Scout" }), "bots/kim/money/about.md": onComputer({ owner: "kim", name: "money", holder: "Money" }), ...notes } });
  const w = machineWorld({ workspaceId: WS });
  const servers = {};
  for (const [id, ownerId, patch] of [["mac_nora", NORA, mac], ["mac_kim", KIM, kim]]) {
    servers[id] = await w.connect(await w.add(id, { ownerId }), { hello: { facts } });
    if (Object.keys(patch).length > 0) assert.equal((await w.call("ws.machine.set", { id, by: ownerId, patch })).ok, true);
  }
  const ops = [];
  const noted = []; // Each start of a bot's own turn, as the object notes it (`workspaceStore/texGiven.js`).
  const env = {
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get: () => ({
        fetch: async (request) => {
          ops.push(opOf(request));
          if (given !== null && opOf(request) === "ws.machine.given") return Response.json(given);
          return await serveMachineCall({ machines: w.machines, machineSockets: w.sockets, sql: {}, rows: { home: () => "object" }, texGiven: { turnStart: (...said) => noted.push(said) } }, opOf(request), JSON.parse(await request.text()));
        },
      }),
    },
    APP_ORIGIN: "https://app.example.test",
  };
  const live = new Map();
  const calls = [];
  const controlPlane = {
    endAnswers: null,
    /** What the minted grant resolves to, over the bot's own run. */
    minted: {},
    /** What the control plane says of the grant, over the usual. */
    grantSays: {},
    async botRunGrant(workspaceId, body) {
      const accessToken = `cat_helper_${live.size + 1}_0000000000000000`;
      calls.push(["grant", workspaceId, body]);
      live.set(await sha256Hex(accessToken), { accessToken, bot: body.bot, helper: body.helper === true });
      return { grant: { accessToken, grantId: "g", expiresAt: w.clock.at + 60 * 60_000, ...this.grantSays } };
    },
    async botRunEnd(workspaceId, body) {
      calls.push(["end", workspaceId, body]);
      if (this.endAnswers !== null) return this.endAnswers;
      const had = body.grants.filter((hash) => live.delete(hash)).length;
      return { status: had > 0 ? "ended" : "none" };
    },
    async texMachineRunGrant() {
      calls.push(["person grant"]);
      return null;
    },
    async texMachineRunRevoke(runId) {
      calls.push(["person end", runId]);
      return { revoked: 0 };
    },
  };
  const bound = [];
  const deps = {
    openStore: async () => notesWorld.store,
    resolve: async (accessToken) => {
      const grant = [...live.values()].find((each) => each.accessToken === accessToken);
      const run = bot(grant.bot, { accessToken });
      return { ...run, ...(grant.helper ? { actorClientId: `${run.actorClientId}.helper` } : {}), ...controlPlane.minted };
    },
    attach: () => {},
    bind: async (_store, as) => (bound.push(as), { ok: true }),
    listVault: async () => [],
    wait: async () => {},
  };
  const asked = async (path, body, who = bot(), handle = who.actorUserId === KIM ? "@kim" : "@nora") =>
    await handleMachineJob(new Request(`${ORIGIN}/agent/machine/${path}`, { method: "POST", body: JSON.stringify(body) }), env, who, { path: `/agent/machine/${path}`, controlPlane, origin: ORIGIN, store: notesWorld.as(who, handle), now: () => w.clock.at, deps });
  const ask = async (...args) => await (await asked(...args)).json();
  const helper = (fields = {}) => ({ workspaceId: WS, machineId: "mac_nora", kind: "helper", jobId: "thread_1", part: 1, tool: "claude", permission: "full", brief: "Count the receipts.", ...fields });
  const sent = (id = "mac_nora") => servers[id].sent.filter((frame) => ["assign", "message", "interrupt", "cancel", "checkRun"].includes(frame.type));
  /** The runner answers each message as it comes. */
  const answering = (id = "mac_nora") => {
    const server = servers[id];
    const send = server.send;
    server.send = function (raw) {
      send.call(server, raw);
      const frame = JSON.parse(raw);
      if (frame.ack === true) queueMicrotask(() => void w.frame(server, { type: "delivered", runId: frame.runId, messageId: frame.messageId, state: "written" }));
      if (frame.type === "checkRun") queueMicrotask(() => void w.frame(server, { type: "runState", runId: frame.runId, askId: frame.askId, state: "running", idleMs: 1200 }));
    };
  };
  return { w, env, servers, notesWorld, controlPlane, deps, calls, live, bound, ops, noted, ask, asked, helper, sent, answering };
}

test("a bot starts a helper on its person's computer, on a grant that is the bot's and that run's alone", async () => {
  const { ask, helper, sent, calls, live, bound } = await setup();
  const said = await ask("assign", helper());
  assert.equal(said.ok, true, JSON.stringify(said));
  const [frame] = sent();
  assert.equal(protocol.parseServerFrame(JSON.stringify(frame)).ok, true);
  assert.deepEqual([frame.type, frame.kind, frame.forBot, frame.fromOwner, frame.folder, frame.computerUse], ["assign", "helper", true, true, "@work", false]);
  assert.match(frame.brief, /^You are a helper of Ledger \(ledger\).*bots\/nora\/ledger\/about\.md/);
  assert.ok(frame.brief.endsWith("\n\nCount the receipts."));
  // A bot's grant of the bot's own person, bound as the bot; never the person's own, and never the asking run's.
  assert.deepEqual(calls, [["grant", WS, { owner: "@nora", bot: "ledger", helper: true, botName: "Ledger" }]]);
  assert.deepEqual(bound, [{ bot: "ledger", name: "Ledger" }]);
  assert.equal(said.grant, await sha256Hex(frame.grant.token));
  assert.equal(live.get(said.grant).accessToken, frame.grant.token);
  assert.notEqual(frame.grant.token, bot().accessToken);
  assert.ok(!JSON.stringify(said).includes(frame.grant.token));
  assert.ok(frame.grant.expiresAt <= said.deadline);
  // Words of its own go as they are.
  await ask("assign", helper({ jobId: "thread_2", system: "Who you are." }));
  assert.deepEqual([sent().at(-1).system, sent().at(-1).brief], ["Who you are.", "Count the receipts."]);
  // A run's session often carries no handle of its person's; the grant is still ended by theirs.
  const other = await setup();
  const nameless = await other.ask("assign", other.helper(), bot(), null);
  assert.equal((await other.ask("cancel", { workspaceId: WS, runId: nameless.runId }, bot(), null)).ok, true);
  assert.deepEqual(other.calls.at(-1), ["end", WS, { owner: "@nora", bot: "ledger", grants: [nameless.grant] }]);
});

test("another person's bot, another workspace's bot and a helper's grant are each refused, and none learns a computer is there", async () => {
  const { ask, helper, sent, calls, ops } = await setup();
  const money = bot("money", { actorUserId: KIM });
  const elsewhere = bot("ledger", { workspaceId: "ws_other" });
  for (const [who, says] of [[money, { ok: false, code: "unknown_machine" }], [elsewhere, { ok: false, code: "unknown_machine" }], [bot("ledger", { helper: { name: "Helper" } }), { error: "forbidden" }], [bot("ledger", { texChatId: "a".repeat(64) }), { error: "forbidden" }], [bot("ledger", { scopes: ["context:read"] }), { error: "forbidden" }]]) {
    const there = await ask("assign", helper(), who);
    assert.deepEqual(there, says);
    assert.deepEqual(await ask("assign", helper({ machineId: "mac_nobody" }), who), there, "a computer that is there reads as one that is not");
  }
  // Nor does "any" find a bot somebody else's computer, or name the workspace it is in.
  assert.deepEqual(await ask("assign", helper({ machineId: "any" }), elsewhere), { ok: false, code: "unknown_machine" });
  assert.deepEqual(await ask("assign", helper({ workspaceId: "ws_other" }), bot()), { ok: false, code: "unknown_machine" });
  assert.deepEqual([sent(), sent("mac_kim"), calls], [[], [], []]);
  assert.ok(!ops.includes("ws.machine.claim") && !ops.includes("ws.machine.assign"));
});

test("a helper's own grant, marked as a helper's, opens none of the routes, while it runs or after", async () => {
  const { w, servers, ask, helper, sent, calls, deps } = await setup();
  const said = await ask("assign", helper());
  const run = { workspaceId: WS, runId: said.runId };
  // The session its token really resolves to: the bot's person and scopes, under the helper's own mark.
  const taken = await deps.resolve(sent()[0].grant.token);
  assert.equal(taken.actorClientId, `${bot().actorClientId}.helper`);
  const before = calls.length;
  for (const state of ["live", "ended"]) {
    if (state === "ended") await w.frame(servers.mac_nora, { type: "result", runId: said.runId, outcome: "finished", answer: "ok", wallMs: 5 });
    for (const [path, body] of [["assign", helper({ jobId: "thread_2" })], ["run", run], ["status", run], ["cancel", run], ["deliver", { ...run, messageId: "m1", text: "Go on." }]]) {
      assert.deepEqual(await ask(path, body, taken), { error: "forbidden" }, `${path}, ${state}`);
    }
  }
  assert.deepEqual([sent().length, calls.length], [1, before]);
  // The bot itself still may.
  assert.equal((await ask("run", run)).ok, true);
});

test("when the object can't say whose grant it is, nothing opens", async () => {
  const { ask, helper, sent, calls } = await setup({ given: { ok: false } });
  assert.deepEqual(await ask("assign", helper()), { ok: false, code: "server_error" });
  assert.deepEqual([sent(), calls], [[], []]);
});

test("while the object can't say whose grant it is, a run already going is not called gone: the caller is told to ask again", async () => {
  // What it cost (2026-12-26): a busy workspace answered one read with a 200 that said no. The caller took its live run
  // for lost and gave the turn up, and its cancel got the same 200, so the run went on beside the next one.
  const { asked, sent, calls } = await setup({ given: { ok: false } });
  for (const path of ["run", "cancel", "status", "deliver"]) {
    const response = await asked(path, { workspaceId: WS, runId: NO_RUN, messageId: "m1", text: "Hello." });
    assert.equal(response.status, 503, path);
    assert.deepEqual(await response.json(), { ok: false, code: "server_error" }, path);
  }
  assert.deepEqual([sent(), calls], [[], []]);
});

test("a computer is only one lent to bots: its owner's own, or everybody's here, and then held to a stranger's rules", async () => {
  // Not lent to any bot, its own person's included.
  const none = await setup({ mac: {} });
  assert.deepEqual(await none.ask("assign", none.helper()), { ok: false, code: "unknown_machine" });
  assert.deepEqual(await none.ask("assign", none.helper({ machineId: "any" })), { ok: false, code: "noComputer" });
  assert.deepEqual(none.calls, []);

  // Kim lends to her own bots alone, then to every bot here.
  const mine = await setup({ kim: { bots: "mine" } });
  assert.deepEqual(await mine.ask("assign", mine.helper({ machineId: "mac_kim" })), { ok: false, code: "unknown_machine" });
  const lent = await setup({ kim: { bots: "workspace" } });
  const said = await lent.ask("assign", lent.helper({ machineId: "mac_kim", computerUse: true, fromOwner: true, askerId: KIM }));
  assert.equal(said.ok, true, JSON.stringify(said));
  const [frame] = lent.sent("mac_kim");
  // What `machine-runner/src/confine.rs` holds a stranger's bot by.
  assert.deepEqual([frame.forBot, frame.fromOwner, frame.computerUse, frame.helpers], [true, false, false, false]);
  assert.equal((await lent.ask("assign", lent.helper({ machineId: "mac_kim", jobId: "t2", tool: "codex" }))).code, "tool");
  // "any" is a computer the same person owns, however widely another is lent.
  await lent.w.call("ws.machine.set", { id: "mac_nora", by: NORA, patch: { bots: "none" } });
  assert.deepEqual(await lent.ask("assign", lent.helper({ jobId: "t3", machineId: "any" })), { ok: false, code: "noComputer" });
  // A card held to its person's own computers uses no lent one, even named.
  const held = await setup({ kim: { bots: "workspace" }, notes: { "bots/nora/ledger/about.md": onComputer({ only_my_computers: "on" }) } });
  assert.deepEqual(await held.ask("assign", held.helper({ machineId: "mac_kim" })), { ok: false, code: "unknown_machine" });
});

test("a refusal made as the run would start says no more than the check before it", async () => {
  const s = await setup({ kim: { bots: "workspace" } });
  const grant = s.controlPlane.botRunGrant;
  // Kim takes it back between the two.
  s.controlPlane.botRunGrant = async function (...args) {
    await s.w.call("ws.machine.set", { id: "mac_kim", by: KIM, patch: { bots: "none" } });
    return grant.apply(this, args);
  };
  assert.deepEqual(await s.ask("assign", s.helper({ machineId: "mac_kim" })), { ok: false, code: "unknown_machine" });
  assert.equal(s.live.size, 0, "the grant nobody holds was left live");
  assert.deepEqual(s.calls.at(-1)[2].grants.length, 1);
});

test("the card's line picks the computer when the start names none", async () => {
  const named = await setup({ kim: { bots: "workspace" }, notes: { "bots/nora/ledger/about.md": onComputer({ computer: "mac_kim" }) } });
  for (const machineId of [undefined, "any"]) assert.equal((await named.ask("assign", named.helper({ machineId, jobId: `t_${machineId}` }))).ok, true);
  assert.deepEqual([named.sent("mac_kim").length, named.sent().length], [2, 0]);
  const any = await setup({ kim: { bots: "workspace" } });
  // The answer says which, so the next part can go back to it; asked again, the same.
  for (let time = 0; time < 2; time += 1) assert.equal((await any.ask("assign", any.helper({ machineId: undefined }))).machineId, "mac_nora");
  assert.deepEqual([any.sent("mac_kim").length, any.sent().length], [0, 1]);
  const typo = await setup({ notes: { "bots/nora/ledger/about.md": onComputer({ computer: "Nora's Mac" }) } });
  assert.deepEqual(await typo.ask("assign", typo.helper({ machineId: undefined })), { ok: false, code: "noComputer" });
});

test("a bot on Tex with our own models starts a helper on the computer its card names, and on none when it names none", async () => {
  const onTex = (lines) => ({ notes: { "bots/nora/ledger/about.md": card({ harness: "pi", ...lines }) } });
  for (const computer of ["any", "mac_nora"]) {
    forgetPlaces();
    const s = await setup(onTex({ computer }));
    const started = await s.ask("assign", s.helper({ machineId: undefined }));
    assert.deepEqual([started.ok, started.machineId, s.sent()[0].forBot], [true, "mac_nora", true], `${computer}, and nothing of the helpers`);
  }
  for (const [lines, fields, code] of [
    [{}, {}, "notComputer"],
    [{ computer: "my mac!" }, {}, "notComputer"],
    [{ computer: "any", only_my_computers: "on" }, {}, "notComputer"],
    // Nobody lent it Kim's: named by the card or by the start, it answers as one that isn't there.
    [{ computer: "mac_kim" }, { machineId: undefined }, "unknown_machine"],
    [{ computer: "any" }, { machineId: "mac_kim" }, "unknown_machine"],
  ]) {
    forgetPlaces();
    const s = await setup(onTex(lines));
    assert.deepEqual(await s.ask("assign", s.helper(fields)), { ok: false, code }, JSON.stringify(lines));
    assert.deepEqual([s.sent(), s.calls], [[], []]);
  }
});

test("a texting grant's own start reads no card", async () => {
  const s = await setup();
  s.controlPlane.texMachineRunGrant = async ({ expiresAt }) => ({ accessToken: "cat_person_run_000000000000", expiresAt });
  const said = await s.ask("assign", s.helper(), texts({ flags: [] }));
  assert.equal(said.ok, true, JSON.stringify(said));
  assert.deepEqual(["forBot" in s.sent()[0], s.sent()[0].grant.token, s.calls], [false, "cat_person_run_000000000000", []]);
});

test("the card is read as the start is asked for: off Tex, off computers, paused, or fenced, nothing starts", async () => {
  const web = {  "bots/nora/environments/web.md": "---\nnetwork: none\n---\n" };
  for (const [lines, code, notes, vault] of [
    [{ system: "runner" }, "not_on_tex"],
    [{ system: null }, "not_on_tex"],
    [{ runs_on: "cloudflare" }, "notComputer"],
    [{ paused: "true" }, "paused"],
    [{ owner: "kim" }, "no_bot"],
    [{ environment: "web" }, "environment"],
    [{ environment: "web" }, "needsSecrets", web, async () => [{ meta: { runnerNetwork: { environment: "web" } } }]],
    [{ environment: "web" }, "vaultUnread", web, async () => Promise.reject(new Error("busy"))],
  ]) {
    forgetPlaces();
    const s = await setup({ notes: { "bots/nora/ledger/about.md": onComputer(lines), ...(notes ?? {}) } });
    if (vault) s.deps.listVault = vault;
    assert.deepEqual(await s.ask("assign", s.helper()), { ok: false, code }, JSON.stringify(lines));
    assert.deepEqual([s.sent(), s.calls], [[], []]);
  }
});

test("a bot that needs secrets starts a helper only on a computer kept for its person's bots", async () => {
  const web = { "bots/nora/ledger/about.md": onComputer({ environment: "web" }), "bots/nora/environments/web.md": "---\nnetwork: none\nrepos: [acme/app]\n---\n" };
  const start = async (options, body = {}) => {
    forgetPlaces();
    const s = await approve(await setup({ notes: web, ...options }), "ledger");
    return { s, said: await s.ask("assign", s.helper(body), bot("ledger")) };
  };
  const kept = { mac: { bots: "mine", dedicated: true } };
  for (const machineId of ["mac_nora", "any"]) {
    const { s, said } = await start(kept, { machineId });
    assert.equal(said.ok, true, JSON.stringify(said));
    const refused = await start({}, { machineId });
    assert.deepEqual(refused.said, { ok: false, code: "needsSecrets" });
    assert.deepEqual([refused.s.sent(), refused.s.calls], [[], []]);
  }
  // Somebody else's is not there, kept or not.
  const kims = await start({ kim: { bots: "mine", dedicated: true } }, { machineId: "mac_kim" });
  assert.deepEqual(kims.said, { ok: false, code: "unknown_machine" });
  // Turned off as the helper starts: nothing is sent, and its grant is ended.
  forgetPlaces();
  const s = await approve(await setup({ notes: web, ...kept }), "ledger");
  const mint = s.controlPlane.botRunGrant;
  s.controlPlane.botRunGrant = async function (...args) {
    s.w.machines.set("mac_nora", { dedicated: false });
    return await mint.apply(this, args);
  };
  assert.deepEqual(await s.ask("assign", s.helper(), bot("ledger")), { ok: false, code: "needsSecrets" });
  assert.deepEqual([s.sent(), s.live.size], [[], 0]);
});

test("light work a bot asks for is counted as light, and anything else it says as heavy", async () => {
  const { ask, helper, w } = await approve(await setup({ mac: { bots: "mine", dedicated: true, limits: { slots: 4 } } }), "ledger");
  const start = async (jobId, more) => (await ask("assign", helper({ jobId, ...more }))).code ?? "started";
  // 8 GB: 6 once the system has its share, with nothing kept for turns on one this small.
  assert.deepEqual([await start("t_1", { weight: "light" }), await start("t_2", { weight: "tiny" }), await start("t_3", {}), await start("t_4", { weight: "light" })], ["started", "busy", "busy", "started"]);
  assert.deepEqual(w.machines.liveRuns("mac_nora").map((run) => run.memoryMb), [2048, 2048]);
  assert.equal(await start("t_5", { weight: "light", machineId: "any" }), "started");
  assert.equal(await start("t_6", { weight: "light", machineId: "any" }), "noComputer");
});

test("a coordinator's turn and a light helper run on the card's small model, and everything else on its own", async () => {
  const [SONNET, HAIKU] = ["claude-sonnet-5-6", "claude-haiku-5-5"];
  const ranOn = async (lines, body) => {
    const s = await setup({ facts: { ...NODE_FACTS, runSettings: true }, notes: { "bots/nora/ledger/about.md": onComputer({ harness: "claude-code", model: SONNET, ...lines }) } });
    const as = bot("ledger");
    const said = await s.ask("assign", body.kind === "turn" ? turnOf() : s.helper(body), as);
    assert.equal(said.ok, true, JSON.stringify(said));
    return s.sent().at(-1).settings?.claudeModel;
  };
  const split = { coordinator: "on", model_small: HAIKU };
  assert.equal(await ranOn(split, { kind: "turn" }), HAIKU);
  assert.equal(await ranOn(split, { weight: "light" }), HAIKU);
  assert.equal(await ranOn(split, {}), SONNET);
  // No small model named, no coordinator, or a card that keeps helpers off it: its own.
  for (const lines of [{ coordinator: "on" }, { model_small: HAIKU }]) assert.equal(await ranOn(lines, { kind: "turn" }), SONNET, JSON.stringify(lines));
  assert.equal(await ranOn({ ...split, model_medium: SONNET, helper_models: "medium or more" }, { weight: "light" }), SONNET);
});

test("only a helper, and nothing in the body says whose", async () => {
  const s = await setup();
  // A helper's body called a turn is no turn (below): it lacks what a turn brings.
  for (const body of [s.helper({ kind: "turn", turnId: "t", attempt: 1 }), s.helper({ kind: "job", folder: "/srv/code" }), s.helper({ kind: undefined }), s.helper({ kind: "bot" }), s.helper({ bot: { ownerId: KIM, name: "money" } })]) assert.equal((await s.ask("assign", body)).error, "invalid_request");
  assert.equal((await s.ask("assign", s.helper({ tool: "antigravity" }))).code, "tool");
  assert.deepEqual([s.sent(), s.calls], [[], []]);
});

test("a grant that is somebody else's, or not bound as the bot, is ended and never sent", async () => {
  for (const wrong of [(s) => (s.controlPlane.minted = { actorUserId: KIM }), (s) => Object.assign(s.controlPlane, { minted: { workspaceId: "ws_other" }, grantSays: { workspaceId: "ws_other" } }), (s) => (s.controlPlane.botRunGrant = async () => ({ grant: null })), (s) => (s.deps.bind = async () => ({ error: "refused" }))]) {
    const s = await setup();
    wrong(s);
    assert.deepEqual(await s.ask("assign", s.helper()), { ok: false, code: "grant" });
    assert.deepEqual([s.sent(), s.live.size], [[], 0]);
  }
});

test("only the bot that started a helper reads, asks after, tells or ends it", async () => {
  const s = await setup({ kim: { bots: "workspace" } });
  s.answering();
  const { runId, grant } = await s.ask("assign", s.helper());
  const before = s.sent().length;
  const strangers = [bot("scout"), bot("money", { actorUserId: KIM }), bot("ledger", { actorUserId: KIM }), bot("ledger", { workspaceId: "ws_other" }), texts(), texts({ actorUserId: KIM })];
  const asks = [["run", {}], ["status", {}], ["cancel", {}], ["deliver", { messageId: "m1", text: "Stop." }]];
  for (const who of strangers) {
    for (const [path, more] of asks) {
      const there = await s.ask(path, { workspaceId: WS, runId, ...more }, who);
      assert.deepEqual(there, { ok: false, code: "unknown_run" }, `${who.actorClientId} ${path}`);
      assert.deepEqual(await s.ask(path, { workspaceId: WS, runId: NO_RUN, ...more }, who), there);
    }
  }
  for (const [path, more] of asks) assert.deepEqual(await s.ask(path, { workspaceId: WS, runId, ...more }, bot("ledger", { helper: { name: "Helper" } })), { error: "forbidden" });
  assert.deepEqual([s.sent().length, s.live.has(grant), s.w.machines.run(runId).state], [before, true, "assigned"]);

  // And the bot does each, speaking as itself.
  assert.equal((await s.ask("run", { workspaceId: WS, runId })).run.kind, "helper");
  assert.deepEqual(await s.ask("status", { workspaceId: WS, runId }), { ok: true, answered: true, online: true, state: "assigned", idleMs: 1200 });
  assert.deepEqual(await s.ask("deliver", { workspaceId: WS, runId, messageId: "m1", text: "Only May." }), { ok: true, state: "written" });
  assert.equal(s.sent().at(-1).from, "ledger");
  assert.equal((await s.ask("deliver", { workspaceId: WS, runId, messageId: "m2", text: "Stop.", interrupt: true })).error, "invalid_request");
  assert.deepEqual(await s.ask("cancel", { workspaceId: WS, runId }), { ok: true });
  assert.deepEqual(s.calls.at(-1), ["end", WS, { owner: "@nora", bot: "ledger", grants: [grant] }]);
});

test("a helper never runs past its grant", async () => {
  const s = await setup();
  s.controlPlane.grantSays = { expiresAt: s.w.clock.at + 5 * 60_000 };
  const said = await s.ask("assign", s.helper());
  assert.deepEqual([said.deadline, s.sent()[0].deadline], [s.w.clock.at + 5 * 60_000, s.w.clock.at + 5 * 60_000]);
});

test("a bot reaches none of its person's own runs on the same computer", async () => {
  const s = await setup();
  s.controlPlane.texMachineRunGrant = async ({ expiresAt }) => ({ accessToken: "cat_person_run_000000000000", expiresAt });
  const { runId } = await s.ask("assign", s.helper(), texts());
  for (const path of ["run", "status", "cancel"]) assert.deepEqual(await s.ask(path, { workspaceId: WS, runId }), { ok: false, code: "unknown_run" });
  assert.equal((await s.ask("run", { workspaceId: WS, runId }, texts())).ok, true);
  assert.equal(s.w.machines.run(runId).state, "assigned");
});

test("asked twice it is one run, a later part ends the earlier one and its grant by name, and an older one is refused", async () => {
  const s = await setup();
  const first = await s.ask("assign", s.helper({ machineId: "any" }));
  await s.w.call("ws.machine.set", { id: "mac_nora", by: NORA, patch: { limits: { slots: 1 } } });
  // With no room for another, a repeat still finds its own run.
  assert.deepEqual(await s.ask("assign", s.helper({ machineId: "any" })), { ...first, already: true });
  assert.equal(s.live.size, 1);
  // While the earlier grant can't be taken back, nothing new starts.
  s.controlPlane.endAnswers = { status: "unknown" };
  assert.deepEqual(await s.ask("assign", s.helper({ part: 2 })), { ok: false, code: "supersede_failed" });
  assert.equal(s.sent().filter((frame) => frame.type === "assign").length, 1);
  s.controlPlane.endAnswers = null;
  const second = await s.ask("assign", s.helper({ part: 2 }));
  assert.equal(second.ok, true, JSON.stringify(second));
  const order = s.calls.map(([kind, , body]) => [kind, body.grants?.[0]]);
  assert.deepEqual(order, [["grant", undefined], ["end", first.grant], ["end", first.grant], ["grant", undefined]]);
  assert.deepEqual([...s.live.keys()], [second.grant]);
  assert.deepEqual(await s.ask("assign", s.helper()), { ok: false, code: "superseded" });
});

test("an end is said only once the helper's grant is gone, flags off or the card gone since, and the computer offline", async () => {
  const s = await setup();
  const { runId, grant } = await s.ask("assign", s.helper());
  s.controlPlane.endAnswers = { status: "unknown" };
  assert.deepEqual(await s.ask("cancel", { workspaceId: WS, runId }), { ok: false, code: "grant_not_ended" });
  s.controlPlane.endAnswers = null;
  s.servers.mac_nora.close(1000, "gone");
  await s.notesWorld.base.delete("bots/nora/ledger/about.md");
  forgetPlaces();
  const later = bot("ledger", { flags: [] });
  assert.deepEqual(await s.ask("cancel", { workspaceId: WS, runId }, later), { ok: true });
  assert.equal(s.live.has(grant), false);
  // Once more on the ended run: still done.
  assert.deepEqual(await s.ask("cancel", { workspaceId: WS, runId }, later), { ok: true });
  assert.equal((await s.ask("run", { workspaceId: WS, runId }, later)).run.state, "ended");
  assert.ok(s.calls.filter(([kind]) => kind === "end").every(([, , body]) => body.grants.length === 1 && body.grants[0] === grant), "an end named no grant, or another's");
  assert.equal(s.calls.some(([kind]) => kind.startsWith("person")), false);
});

// A bot's own turn (`kind: "turn"`).
const turnBot = (name = "ledger", over = {}) => bot(name, over);
const START = { name: "start_thread", description: "Start a thread.", inputSchema: { type: "object", properties: {}, additionalProperties: false } };
const turnOf = (fields = {}) => ({ workspaceId: WS, machineId: "any", kind: "turn", turnId: "bot_0123456789abcdef", attempt: 1, tool: "claude", permission: "full", system: "Who you are.", brief: "Ana asks for the total.", workTools: [START], ...fields });

/** The run's own connection, on the grant its computer was sent. */
function connectionOf(w, said, { tex = async () => ({ ok: true, text: "Started t-1." }), client = "context_bot_runner_ledger.helper", token = w.live.get(said.grant)?.accessToken } = {}) {
  const asked = [];
  const session = { ...bot("ledger", { accessToken: token }), actorClientId: client };
  const store = {};
  attachTurnTools(store, session, { ...w.env, TEXTING: { botTurnWork: async (call) => (asked.push(call), await tex(call)) } });
  return { asked, tools: store.turnTools };
}

test("a bot's own turn starts on its owner's computer, on a grant of its own, and its run alone holds the thread tools", async () => {
  const w = await setup();
  const said = await w.ask("assign", turnOf(), turnBot());
  assert.equal(said.ok, true, JSON.stringify(said));
  const [frame] = w.sent();
  assert.equal(protocol.parseServerFrame(JSON.stringify(frame)).ok, true);
  assert.deepEqual([frame.kind, frame.forBot, frame.fromOwner, frame.system, frame.brief], ["helper", true, true, "Who you are.", "Ana asks for the total."]);
  assert.equal(w.calls[0][2].helper, true, "its grant is marked, so it starts nothing and spends nothing here");
  const { asked, tools } = connectionOf(w, said);
  assert.deepEqual(await tools.list(), [START]);
  assert.deepEqual(await tools.call("start_thread", { name: "x" }), { content: [{ type: "text", text: "Started t-1." }] });
  assert.deepEqual(asked, [{ workspaceId: WS, bot: "ledger", turnId: "bot_0123456789abcdef", name: "start_thread", args: { name: "x" } }]);
  // Context's own tools, and one nobody gave it, are not Tex's to answer.
  for (const name of ["orient", "write_note", "stop_thread", "__proto__", 7]) assert.equal(await tools.call(name, {}), null, String(name));
  assert.equal(asked.length, 1);
  // The same start again is the same run; the run's end takes the tools away.
  assert.equal((await w.ask("assign", turnOf(), turnBot())).runId, said.runId);
  assert.equal((await w.ask("cancel", { workspaceId: WS, runId: said.runId }, turnBot())).ok, true);
  assert.equal(w.live.size, 0, "a cancel ends its grant at once");
  w.w.machines.end(said.runId, { outcome: "cancelled" });
  assert.deepEqual([await tools.list(), await tools.call("start_thread", {})], [[], null]);
});

test("a bot's own turn starts on a server whose long work has all its places, and takes none of them", async () => {
  // Four threads: three long runs at once. A bot's own turn reaches the runner as a helper, and is no long work.
  const s = await approve(await setup({ mac: { bots: "mine", dedicated: true }, facts: { ...NODE_FACTS, memoryMb: 131_072, sizedRuns: true, keepsMb: 2048, cores: 4 } }), "ledger");
  const own = (n, machineId) => s.ask("assign", turnOf({ turnId: `bot_${String(n).padStart(16, "0")}`, machineId }), turnBot());
  assert.equal((await own(1, "any")).ok, true);
  const helpers = [];
  for (let n = 0; n < 3; n += 1) helpers.push(await s.ask("assign", s.helper({ jobId: `t_${n}` })));
  assert.deepEqual(helpers.map(({ ok }) => ok), [true, true, true]);
  assert.equal((await s.ask("assign", s.helper({ jobId: "t_4" }))).code, "busy");
  assert.equal((await own(2, "any")).ok, true);
  assert.equal((await own(3, "mac_nora")).ok, true);
  assert.equal((await s.ask("assign", s.helper({ jobId: "t_5" }))).code, "busy");
  s.w.machines.end(helpers[0].runId, { outcome: "finished" });
  assert.equal((await s.ask("assign", s.helper({ jobId: "t_6" }))).ok, true);
  // It may still use as much memory as heavy work.
  assert.equal(s.w.machines.liveRuns("mac_nora").filter((run) => run.turn !== undefined).every((run) => run.memoryMb === 6144), true);
});

test("the object notes a bot's own turn it had no place for, by the bot's mail name, and forgets it once one starts", async () => {
  for (const [computer, code] of [["mac_nora", "busy"], ["any", "noComputer"]]) {
    const s = await setup({ notes: { "bots/nora/ledger/about.md": onComputer({ computer }) } });
    s.w.machines.set("mac_nora", { limits: { ...s.w.machines.get("mac_nora").limits, slots: 1, keepOneForOwner: false } });
    const [first] = [await s.ask("assign", s.helper()), await s.ask("assign", s.helper({ jobId: "thread_2" }))];
    assert.equal((await s.ask("assign", turnOf(), turnBot())).code, code);
    s.w.machines.end(first.runId, { outcome: "finished" });
    assert.equal((await s.ask("assign", turnOf(), turnBot())).ok, true);
    assert.deepEqual(s.noted, [["ledger", "busy"], ["ledger", null]], `${computer}, and nothing of the helpers`);
  }
});

test("nobody else is shown a turn's thread tools or has a call taken", async () => {
  const w = await setup();
  const said = await w.ask("assign", turnOf(), turnBot());
  const helper = await w.ask("assign", w.helper(), turnBot());
  const others = [
    connectionOf(w, helper),
    connectionOf(w, said, { token: "cat_somebody_else_000000000" }),
  ];
  for (const { asked, tools } of others) assert.deepEqual([await tools.list(), await tools.call("start_thread", {}), asked.length], [[], null, 0]);
  for (const client of ["context_bot_runner_ledger", "context_texts", "context_console"]) assert.equal(connectionOf(w, said, { client }).tools, undefined, client);
});

test("a thread tool that got no answer says it may have been done, and a refusal is passed on", async () => {
  const w = await setup();
  const said = await w.ask("assign", turnOf(), turnBot());
  const lost = await connectionOf(w, said, { tex: async () => { throw new Error("lost"); } }).tools.call("start_thread", {});
  assert.equal(lost.isError, true);
  assert.match(lost.content[0].text, /may or may not have been done/);
  const refused = await connectionOf(w, said, { tex: async () => ({ ok: false, text: "This turn is over." }) }).tools.call("start_thread", {});
  assert.deepEqual([refused.isError, refused.content[0].text], [true, "This turn is over."]);
});

test("a turn is refused off the card's own lines, and on anybody else's computer", async () => {
  const cases = [
    [{ harness: "pi", runs_on: "worker", computer: "mac_nora" }, {}, "notComputer"],
    [{}, { tool: "codex" }, "tool"],
    // Lent to every bot here, and named by the card: still a colleague's, and a turn carries the bot's chat.
    [{ computer: "mac_kim" }, {}, "unknown_machine"],
    [{ paused: "true" }, {}, "paused"],
    [{ system: "runner" }, {}, "not_on_tex"],
  ];
  for (const [lines, fields, code] of cases) {
    const w = await setup({ notes: { "bots/nora/ledger/about.md": onComputer(lines) }, kim: { bots: "workspace" } });
    assert.equal((await w.ask("assign", turnOf(fields), turnBot())).code, code, JSON.stringify(lines));
    assert.deepEqual([w.sent().length, w.sent("mac_kim").length, w.live.size], [0, 0, 0]);
  }
  // The body can't pick another computer than the card's.
  const w = await setup({ kim: { bots: "workspace" } });
  await w.ask("assign", turnOf({ machineId: "mac_kim" }), turnBot());
  assert.deepEqual([w.sent().length, w.sent("mac_kim").length], [1, 0]);
  // The run itself, a helper of the bot's, another bot and the person's texts reach no turn of it.
  const said = await w.ask("assign", turnOf(), turnBot());
  const itself = turnBot("ledger", { accessToken: w.live.get(said.grant).accessToken });
  assert.equal((await w.ask("assign", turnOf({ turnId: "bot_next" }), itself)).error, "forbidden");
  for (const who of [turnBot("scout"), texts()]) assert.equal((await w.ask("run", { workspaceId: WS, runId: said.runId }, who)).code, "unknown_run");
});

test("a turn's thread tools are checked before anything starts", async () => {
  const w = await setup();
  const bad = [
    "start_thread",
    [{ ...START, name: "write_note" }],
    [{ ...START, name: "orient" }],
    [{ ...START, name: "manage" }],
    [START, START],
    [{ ...START, extra: 1 }],
    [{ ...START, inputSchema: null }],
    [{ ...START, name: "Start Thread" }],
    [{ ...START, description: "x".repeat(33_000) }],
    Array.from({ length: 21 }, (_, n) => ({ ...START, name: `tool_${n}` })),
  ];
  for (const workTools of bad) assert.equal((await w.ask("assign", turnOf({ workTools }), turnBot())).error_description, "workTools", JSON.stringify(workTools).slice(0, 60));
  assert.equal((await w.ask("assign", turnOf({ system: undefined }), turnBot())).error_description, "system");
  assert.deepEqual([w.sent().length, w.live.size], [0, 0]);
});

test("a helper lasts two hours only on a computer kept for its person's bots, its grant and logins as long", async () => {
  const HOUR = 60 * 60_000;
  const kept = { bots: "mine", dedicated: true };
  const start = async (mac, make, ttl = 2 * HOUR) => {
    forgetPlaces();
    const s = await approve(await setup({ mac }), "ledger");
    s.controlPlane.grantSays = { expiresAt: s.w.clock.at + ttl };
    const said = await s.ask("assign", make(s), bot("ledger"));
    assert.equal(said.ok, true, JSON.stringify(said));
    const [assign] = s.sent();
    const { deadline } = s.w.machines.run(said.runId);
    // One end for all of it: what the caller is told, what the runner is sent, and the run its logins are checked against.
    assert.deepEqual([assign.deadline, deadline], [said.deadline, said.deadline]);
    assert.ok(assign.grant.expiresAt >= said.deadline, "the grant is good to the end");
    return { minutes: (said.deadline - s.w.clock.at) / 60_000, long: s.calls[0][2].long === true };
  };
  const helper = (body) => (s) => s.helper({ deadline: s.w.clock.at + 9 * HOUR, ...body });
  for (const machineId of ["mac_nora", "any"]) {
    assert.deepEqual(await start(kept, helper({ machineId })), { minutes: 120, long: true });
    assert.deepEqual(await start({ bots: "mine" }, helper({ machineId })), { minutes: 30, long: false }, "a computer she also uses");
  }
  assert.deepEqual(await start(kept, (s) => s.helper({ deadline: s.w.clock.at + 5 * 60_000 })), { minutes: 5, long: true });
  assert.deepEqual(await start({ ...kept, limits: { longestRunMs: 45 * 60_000 } }, helper()), { minutes: 45, long: true }, "never past its owner's longest run");
  assert.deepEqual(await start(kept, helper(), HOUR), { minutes: 60, long: true }, "never past its grant");
  assert.deepEqual(await start(kept, (s) => turnOf({ deadline: s.w.clock.at + 9 * HOUR })), { minutes: 30, long: false }, "a turn is short anywhere");
});

for (const kind of ["helper", "turn"]) for (const boxed of [false, true]) test(`a ${kind} ${boxed ? "in a box" : "on a kept computer"} has its own run's logins, by the bot's approved version and its own grant`, async () => {
  const notes = { "bots/nora/ledger/about.md": onComputer({ environment: "web" }), "bots/nora/environments/web.md": "---\nnetwork: full\nrepos: [acme/app]\n---\n" };
  const saved = (createdBy, host) => ({ meta: { createdBy, runnerNetwork: { environment: "web", host, header: "Authorization", scheme: "Bearer" } } });
  const s = await setup({ notes, mac: { bots: "mine", dedicated: true }, facts: { ...NODE_FACTS, loginForwarder: true, environments: boxed, memoryMb: 65_536 } });
  s.deps.listVault = async () => [saved(NORA, "api.example.org"), saved(KIM, "api.kims.example")];
  const start = (body = {}) => s.ask("assign", kind === "turn" ? turnOf(body) : s.helper(body), bot("ledger"));
  // Nobody approved the bot yet, or somebody changed it since.
  for (const machineId of ["mac_nora", "any"]) assert.equal((await start({ machineId })).ok, false);
  assert.deepEqual([s.sent(), s.live.size], [[], 0]);
  const readNow = async () => await wordsOf(s, "ledger");
  const read = await readNow();
  s.w.machines.logins.approve(NORA, "ledger", "a".repeat(64));
  // A turn goes where its card says, here any computer of its person's, and none would take it.
  assert.equal((await start({ machineId: "mac_nora" })).code, kind === "turn" ? "noComputer" : "loginApproval");
  s.w.machines.logins.approve(NORA, "ledger", read.version);
  const said = await start({ machineId: "any" });
  assert.equal(said.ok, true, JSON.stringify(said));
  assert.deepEqual(s.sent().at(-1).logins, { url: `${ORIGIN}/machines/out`, hosts: ["api.example.org"] });
  // In a box, its environment too, as approved; a quick turn is over before a repository would be there.
  assert.deepEqual(s.sent().at(-1).environment, boxed ? { network: "full", ...(kind === "turn" ? {} : { repos: ["acme/app"] }) } : undefined);
  if (boxed) assert.match(s.sent().at(-1).system, kind === "turn" ? /not in this box: acme\/app/ : /cloned into ~\/work \(acme\/app\)/);
  const { logins } = s.w.machines.run(said.runId);
  assert.deepEqual([logins.grantHash, logins.ownerId, logins.bot, logins.environment, logins.repos], [said.grant, NORA, "ledger", "web", ["acme/app"]]);
  if (boxed) {
    // A brief as long as one may be is sent whole: what the box adds is in the system prompt.
    s.w.machines.end(said.runId, { outcome: "finished" });
    const long = "x".repeat(32_000);
    assert.equal((await start({ machineId: "any", ...(kind === "turn" ? { turnId: "bot_long" } : { jobId: "job_long" }), brief: long })).ok, true);
    assert.equal(s.sent().at(-1).brief, long);
  }
  // Where the bots' GitHub App is for this workspace, the tool is told what it reaches and what to commit as.
  Object.assign(s.env, { BOT_GITHUB_APP_ID: "1", BOT_GITHUB_INSTALLATION_ID: "2", BOT_GITHUB_APP_KEY: "a made up PRIVATE KEY", BOT_GITHUB_APP_SLUG: "context-bots", BOT_GITHUB_BOT_USER_ID: "42", BOT_GITHUB_WORKSPACES: createHash("sha256").update(WS).digest("hex") });
  const again = kind === "turn" ? { turnId: "bot_fedcba9876543210" } : { jobId: "thread_gh" };
  // The yes from before doesn't cover GitHub.
  assert.equal((await start({ machineId: "any", ...again })).ok, false);
  s.w.machines.logins.approve(NORA, "ledger", (await readNow()).version);
  const next = await start({ machineId: "any", ...again });
  assert.equal(next.ok, true, JSON.stringify(next));
  const frame = s.sent().at(-1);
  assert.deepEqual(frame.logins.hosts, ["github.com", "api.github.com", "api.example.org"]);
  assert.match(boxed || kind === "turn" ? frame.system : frame.brief, /For GitHub too, in your repositories alone: .* Commit as .*<42\+context-bots\[bot\]@users\.noreply\.github\.com>\. Your repositories: acme\/app\./);
});

/** Two bots of Nora's on her kept computer: ledger, whose environment has a saved login, and scout, whose has none. */
async function keptForTwo() {
  const environment = "---\nnetwork: none\nrepos: [acme/app]\n---\n";
  const notes = { "bots/nora/ledger/about.md": onComputer({ environment: "web" }), "bots/nora/scout/about.md": onComputer({ name: "scout", holder: "Scout", environment: "dev" }), "bots/nora/environments/web.md": environment, "bots/nora/environments/dev.md": environment };
  const s = await setup({ notes, mac: { bots: "mine", dedicated: true }, facts: { ...NODE_FACTS, loginForwarder: true, runSettings: true, sizedRuns: true } });
  s.deps.listVault = async () => [{ meta: { createdBy: NORA, runnerNetwork: { environment: "web", host: "api.example.org", header: "Authorization", scheme: "Bearer" } } }];
  await approve(s, "ledger", "scout");
  return { ...s, readNoteForGateway, start: (name, body = {}) => s.ask("assign", s.helper({ jobId: `thread_${name}`, weight: "light", ...body }), bot(name)) };
}

test("no run with logins starts beside another environment's run", async () => {
  const s = await keptForTwo();
  const other = await s.start("scout");
  assert.equal(other.ok, true, JSON.stringify(other));
  assert.equal(s.sent().at(-1).logins, undefined);
  assert.equal((await s.start("ledger")).code, "busy");
  await s.w.frame(s.servers.mac_nora, { type: "result", runId: other.runId, outcome: "finished", answer: "Done.", wallMs: 5 });
  const said = await s.start("ledger");
  assert.equal(said.ok, true, JSON.stringify(said));
  // It has both: its size, and its logins.
  assert.deepEqual([s.sent().at(-1).logins?.hosts, s.sent().at(-1).memoryMb], [["api.example.org"], 2048]);
});

test("a helper with logins runs by the words its person approved, not by an earlier read of the card", async () => {
  const s = await keptForTwo();
  let reads = 0;
  s.deps.readNote = async (...args) => {
    const note = await s.readNoteForGateway(...args);
    if (!args[2].endsWith("ledger/about.md") || (reads += 1) > 1) return note;
    return { opened: { ...note.opened, text: note.opened.text.replace("harness:", "model: claude-haiku-5-5\nharness:") } };
  };
  const said = await s.start("ledger");
  assert.equal(said.ok, true, JSON.stringify(said));
  assert.equal(reads, 2);
  assert.equal(s.sent().at(-1).settings?.claudeModel, undefined);
});
