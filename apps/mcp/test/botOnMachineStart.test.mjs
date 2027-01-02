/**
 * The start of a bot's run on a lent computer, step by step (`src/botRunner/machineRunGate.js`): a step that never
 * answers is named and given up, and a grant call that failed is not read as a refusal. Found on a preview, where a
 * start stayed "starting" with no reason (SUPA-316). Fake values throughout.
 */
import { world } from "./botOnMachineWorld.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { cloudStateOf, endComputerGrant, finishComputerRun, startComputerRun } from "../src/botRunner/machineRunGate.js";

const WS = "ws_team";
const TOKEN = "cat_" + "a".repeat(64);
const ENV = { WORKSPACE_STORE: {}, PUBLIC_ORIGIN: "https://mcp.example.invalid" };

test("a start step that never answers is given up with its name, and each step is named as it begins", async () => {
  const marks = [];
  const ended = [];
  const never = new Promise(() => {});
  const answer = await startComputerRun(
    ENV,
    { workspaceId: WS, bot: "ledger", owner: "@nora", kind: "mail", note: null, items: 1 },
    async () => ({ ok: false, code: "offline" }),
    {
      stepMs: 20,
      mark: (stage) => void marks.push(stage),
      controlPlane: { botRunGrant: async () => ({ grant: { accessToken: `${TOKEN}nora`, expiresAt: 1, workspaceId: WS } }), botRunEnd: async (...args) => void ended.push(args) },
      resolve: () => never,
    },
  );
  assert.deepEqual(answer, { ok: false, reason: "timeout_session" });
  assert.deepEqual(marks, ["cloud", "grant", "session"]);
  assert.equal(ended.length, 1, "the grant minted for a start that stalled is ended");
});

test("a grant call that fails is told apart from one the control plane refused", async () => {
  const place = async () => ({ ok: false, code: "offline" });
  const ask = { workspaceId: WS, bot: "ledger", owner: "@nora", kind: "mail", note: null, items: 1 };
  const failed = await startComputerRun(ENV, ask, place, { controlPlane: { botRunGrant: async () => { throw Object.assign(new Error("status 503"), { status: 503 }); }, botRunEnd: async () => null } });
  assert.deepEqual(failed, { ok: false, reason: "controlPlane503" });
  const refused = await startComputerRun(ENV, ask, place, { controlPlane: { botRunGrant: async () => ({ grant: null }), botRunEnd: async () => null } });
  assert.deepEqual(refused, { ok: false, reason: "noGrant" });
});

// Threat: "a card is switched to a computer while its cloud run is going, the computer start is refused, and the cloud
// run loses Context". A bot has one grant row: a mint replaces the running token, and an end ends it.
test("while the bot's cloud run is live, a computer start mints nothing and ends nothing", async () => {
  const ask = { workspaceId: WS, bot: "ledger", owner: "@nora", kind: "mail", note: null, items: 1 };
  const start = async (cloudState) => {
    const calls = [];
    const answer = await startComputerRun(ENV, ask, async () => ({ ok: false, code: "offline" }), {
      stepMs: 20,
      cloudState,
      controlPlane: { botRunGrant: async () => (calls.push("mint"), { grant: null }), botRunEnd: async () => (calls.push("end"), null) },
    });
    return { reason: answer.reason, calls };
  };
  assert.deepEqual(await start(async () => "running"), { reason: "cloudRun", calls: [] });
  // A cloud start holds its grant before its runner says "running".
  assert.deepEqual(await start(async () => "waiting"), { reason: "cloudRun", calls: [] });
  // Not knowing is not "nothing is running".
  assert.deepEqual(await start(async () => "unread"), { reason: "cloudUnread", calls: [] });
  assert.deepEqual(await start(async () => { throw new Error("down"); }), { reason: "cloudUnread", calls: [] });
  assert.deepEqual(await start(() => new Promise(() => {})), { reason: "cloudUnread", calls: [] });
  // Nothing going there, or no cloud runner at all: it goes on to the mint.
  for (const state of ["idle", "paused", null]) assert.deepEqual(await start(async () => state), { reason: "noGrant", calls: ["mint"] });
});

test("a computer run that ends while a cloud run is live leaves the grant to the cloud run", async () => {
  const calls = [];
  const controlPlane = { botRunGrant: async () => (calls.push("mint"), { grant: null }), botRunEnd: async () => (calls.push("end"), null) };
  const done = { workspaceId: WS, bot: "ledger", owner: "@nora", kind: "mail", run: {} };
  assert.deepEqual(await finishComputerRun(ENV, done, { controlPlane, cloudState: async () => "running" }), { ok: false });
  await endComputerGrant(ENV, done, { controlPlane, cloudState: async () => "running" });
  assert.deepEqual(calls, []);
  // Otherwise the run's grant always ends, also when the cloud runner can't be asked.
  for (const cloudState of [async () => "idle", async () => "unread", async () => { throw new Error("down"); }]) {
    calls.length = 0;
    await endComputerGrant(ENV, done, { controlPlane, cloudState });
    assert.deepEqual(calls, ["end"]);
  }
});

test("the cloud runner is asked for the bot's own state, and one that does not answer is unread", async () => {
  const asked = [];
  const bound = (reply) => ({ BOT_RUNNER: { fetch: async (url, init) => (asked.push([url, JSON.parse(init.body)]), reply()) } });
  assert.equal(await cloudStateOf({}, { workspaceId: WS, bot: "ledger" }), null);
  assert.equal(await cloudStateOf(bound(() => Response.json({ state: "running" })), { workspaceId: WS, bot: "ledger" }), "running");
  assert.deepEqual(asked, [["https://bot-runner/status", { workspaceId: WS, bot: "ledger" }]]);
  assert.equal(await cloudStateOf(bound(() => new Response("busy", { status: 503 })), { workspaceId: WS, bot: "ledger" }), "unread");
  assert.equal(await cloudStateOf(bound(() => { throw new Error("down"); }), { workspaceId: WS, bot: "ledger" }), "unread");
});

test("a bot whose turns Tex starts on computers is never started there the old way too", async () => {
  const start = async ({ wired = async () => ({ on: true }), lines = { system: "tex" } } = {}) => {
    const placed = [];
    const ended = [];
    const props = { runs_on: "computer", harness: "claude-code", billing: "subscription", ...lines };
    const deps = {
      readNote: async () => ({ opened: { text: `---\n${Object.entries(props).map(([key, value]) => `${key}: ${value}`).join("\n")}\n---\n`, noteId: "card" } }),
      controlPlane: { botRunGrant: async () => ({ grant: { accessToken: "cat_x", grantId: "g", expiresAt: 1e15 } }), botRunEnd: async () => (ended.push(1), { status: "ended" }) },
      resolve: async () => ({ workspaceId: "ws_team", actorUserId: "user_nora", actorClientId: "context_bot_runner_ledger", scopes: ["context:read", "context:write"] }),
      openStore: async () => ({}),
      attach: () => {},
      findCard: async () => ({ path: "bots/nora/ledger/about.md", name: "Ledger", owner: "@nora", mine: true, props }),
      bind: async () => ({ ok: true }),
      listVault: async () => [],
    };
    const said = await startComputerRun({ TEXTING: { runWired: wired } }, { workspaceId: "ws_team", bot: "ledger", owner: "@nora", kind: "mail" }, (fields) => (placed.push(fields), { ok: true, runId: "run_1" }), deps);
    return [said.reason ?? "started", placed.length, ended.length > 0];
  };
  assert.deepEqual(await start(), ["onTex", 0, true]);
  assert.deepEqual(await start({ wired: async () => { throw new Error("lost"); } }), ["busy", 0, true]);
  // Moved back, or with Tex's own switch off, it starts as before.
  for (const as of [{ lines: {} }, { wired: async () => ({ on: false }) }]) assert.deepEqual((await start(as)).slice(0, 2), ["started", 1], JSON.stringify(as));
});

test("a run that was starting when Bots was turned off is stopped as soon as it is there", async () => {
  let on = true;
  const w = world({ botsOn: () => on });
  const machine = await w.add("mch_nora", "user_nora");
  const server = await w.connect(machine);
  on = false;
  await w.deliver();
  assert.equal(w.assigns(server).length, 1);
  assert.deepEqual(server.sent.filter((frame) => frame.type === "cancel").map(({ runId }) => runId), [w.assigns(server)[0].runId]);
  on = true;
  const other = world({ botsOn: () => on });
  const still = await other.connect(await other.add("mch_nora", "user_nora"));
  await other.deliver();
  assert.deepEqual([other.assigns(still).length, still.sent.filter((frame) => frame.type === "cancel").length], [1, 0]);
});
