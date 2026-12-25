/**
 * Bots on Tex's system (`src/botRunner/texBots.js`, `deliver.js` `texFirst`, `workspaceStore/texHelpers.js`; SUPA-367).
 * A message for a bot whose card says `system: tex` reaches Tex on a grant of that run's own; a bot whose helper finished
 * gets a fresh grant only when its own earlier run started that helper; and everything else goes the way it went before.
 * The control plane here keeps grants as the real one does with a grant for each run
 * (`apps/convex/__tests__/botRunGrants.test.ts`). Fake values throughout.
 *
 * ## Sabotage record
 *
 * Each of these, broken once, failed a test here. The record: the bot, the helper or the run's hash not compared, no
 * expiry, a settled row kept. The grant: its person, card path, flag, `system`, pause or binding not checked, a refusal
 * leaving it live, an end naming none, minting before Tex is asked, a token in a log. The door: any client, one whose id
 * only contains a bot's, a read-only one or one with the flag off saying it started a helper, and staging's binding
 * asking for a wake. Delivery: a lost answer going to the box, a bot without `system: tex` offered to Tex, words the bot
 * may not read, a card on another engine offered to Tex, the box running a Tex bot, a Tex that can't be asked read as off, the gate read off the environment.
 * A second wake for one helper, and a message handed over while the box is at work or can't say.
 * Lost turns: one that acted, or was already delivered again, delivered again; the run found without its bot's id; two
 * reports at once delivering twice; the old grant left live; an untaken message kept as Tex's; the sign left off.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import mail from "../../../packages/shared/src/mail.cjs";
import botRun from "../../../packages/shared/src/texContract/botRun.cjs";
import { texFirst, messageOf } from "../src/botRunner/deliver.js";
import { serveRunnerGate } from "../src/botRunner/gate.js";
import { helperAction, serveBotLost, serveBotWake, serveTexBotMessage } from "../src/botRunner/texBots.js";
import { serveTexMcp } from "../src/http/texMcpDoor.js";
import { TEX_STAGING_DEPLOYMENT } from "../src/context/identity.js";
import { callToolForSession } from "../src/tools/session.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { TEX_GIVEN_OP } from "../src/workspaceStore/texGiven.js";
import { TEX_HELPER_OP } from "../src/workspaceStore/texHelpers.js";
import { durableSqlite } from "./durableSqlite.mjs";

const { BOT_HELPER_TTL_MS, BOT_LOST_PATH, BOT_WAKE_PATH, readBotRunAnswer, readLostCall, readWakeCall } = botRun;
const WS = "ws_crew";
const OTHER = "ws_other";
const PATH = "bots/nora/ledger/about.md";
const hashOf = (token) => createHash("sha256").update(token).digest("hex");
const cardText = (lines = {}) => `---\n${Object.entries({ kind: "agent", holder: "Ledger", bot: "claude", mail_name: "ledger", belongs_to: '"@nora"', system: "tex", harness: "pi", ...lines }).filter(([, value]) => value !== null).map(([key, value]) => `${key}: ${value}`).join("\n")}\n---\n`;

/** The real workspace object, with one bot's card in it. */
async function objectOf(workspaceId, { lines = {}, exports, env = {}, now = null } = {}) {
  const { sql, transact } = durableSqlite();
  const waits = [];
  const object = new WorkspaceStore(
    {
      id: { toString: () => `object-${workspaceId}` },
      storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
      waitUntil: (promise) => waits.push(promise),
      getWebSockets: () => [],
      acceptWebSocket() {},
      setWebSocketAutoResponse() {},
      exports,
    },
    { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret", ...env },
  );
  const store = object.ready();
  store.rows.pinWorkspace(workspaceId);
  store.rows.put(["areas", "bots", "bots/nora", "bots/nora/ledger", "bots/nora/ledger/mail"].map((path, index) => ({ id: `f-${index}`, path, kind: "folder", at: 1 })));
  const put = async (n, path, text, at = 2) => {
    const noteId = `0199a000-0000-7000-8000-0000000000${String(n).padStart(2, "0")}`;
    const { etag } = await store.objects.put(`notes/${noteId}.md`, text);
    store.rows.put([{ id: `row-${n}`, noteId, path, kind: "file", storageKey: `notes/${noteId}.md`, etag, at }]);
    store.areaRoutines.bots.forget();
    return noteId;
  };
  const botId = await put(1, PATH, cardText(lines));
  store.rows.putRules({ etag: "m.1", accessVersion: 1, folders: [{ prefix: "bots", visibility: "team" }], notes: [] }, "member");
  store.rows.setHome("object");
  store.rows.markBackfilled(1);
  if (now !== null) store.texHelpers = (await import("../src/workspaceStore/texHelpers.js")).texHelpers(store, { now });
  const call = async (op, fields) =>
    await (await object.fetch(new Request(`https://store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId, ...fields }) }))).json();
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await Promise.allSettled(waits.splice(0));
    }
  };
  return { object, store, call, put, settle, botId };
}

/** The gateway's side: grants, sessions, the bot's card as its person reads it, and Tex. */
function gateway({ card = {}, flags = ["bots.on-tex"], off = false, bound = { ok: true }, tex = async () => ({ taken: true, keeps: true }), wired = async () => ({ on: true }), users = { nora: "u_nora" } } = {}) {
  const live = new Map();
  const kept = new Map();
  const seen = { kept, asked: [], told: [], bound: [], ended: [], wired: [] };
  let made = 0;
  const current = { path: PATH, props: { system: "tex", harness: "pi" }, name: "Ledger", owner: "@nora", mine: true, ...card };
  const objects = new Map();
  const deps = {
    controlPlane: {
      botRunGrant: async (workspaceId, ask) => {
        seen.asked.push({ workspaceId, ...ask });
        if (off) return { grant: null, off: true };
        const userId = users[ask.owner.replace("@", "")];
        if (userId === undefined) return { grant: null };
        const accessToken = `cat_${String(++made).padStart(64, "0")}`;
        live.set(hashOf(accessToken), { workspaceId, userId, bot: ask.bot, accessToken });
        return { grant: { accessToken, grantId: `g${made}`, expiresAt: 1000 + made, workspaceId } };
      },
      botRunEnd: async (_workspaceId, { grants }) => {
        seen.ended.push(grants);
        for (const hash of grants ?? [...live.keys()]) live.delete(hash);
        return { status: "ended" };
      },
    },
    resolve: async (token) => {
      const held = live.get(hashOf(token));
      if (held === undefined) throw new Error("no session");
      return { workspaceId: held.workspaceId, actorUserId: held.userId, actorClientId: `context_bot_runner_${held.bot}`, grantId: "g", scopes: ["context:read", "context:write"], flags, accessToken: token };
    },
    openStore: async () => ({}),
    attach: () => {},
    findCard: async () => current,
    bind: async (_store, what) => (seen.bound.push(what), bound),
    wait: async () => {},
    openWorkspace: (_env, id) => (objects.has(id)
      ? { texHelper: (fields) => objects.get(id).call(TEX_HELPER_OP, fields), texGiven: (fields) => objects.get(id).call(TEX_GIVEN_OP, fields) }
      : { texHelper: async () => ({ found: false }), texGiven: async ({ act, run, ...rest }) => (act === "given" ? kept.set(run, rest) : kept.delete(run), { ok: true }) }),
    timeoutMs: 50,
  };
  const env = { CONTEXT_BOT_RUNNER: "on", TEXTING: { botRun: async (call) => (seen.told.push(call), await tex(call)), runWired: async (ask) => (seen.wired.push(ask), await wired(ask)) } };
  const message = async (body = {}) => {
    const response = await serveTexBotMessage(new Request("https://tex-bots/message", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", botName: "Ledger", message: { type: "mail", urgent: true, from: "@nora", text: "hello" }, ...body }) }), env, deps);
    return { status: response.status, ...(await response.json()) };
  };
  const wake = async (body) => {
    const response = await serveBotWake(new Request(`https://tex-mcp${BOT_WAKE_PATH}`, { method: "POST", body: JSON.stringify(body) }), env, deps);
    return { status: response.status, ...(await response.json()) };
  };
  const lost = async (body) => {
    const response = await serveBotLost(new Request(`https://tex-mcp${BOT_LOST_PATH}`, { method: "POST", body: JSON.stringify(body) }), env, deps);
    return response.status;
  };
  /** A live run of the bot, and its door calls. */
  const run = async (workspaceId = WS, bot = "ledger", owner = "@nora") => {
    const { grant } = await deps.controlPlane.botRunGrant(workspaceId, { owner, bot, onTex: true });
    const session = await deps.resolve(grant.accessToken);
    return { token: grant.accessToken, hash: hashOf(grant.accessToken), session, says: (args, as = session) => helperAction(args, as, { env, token: grant.accessToken }, deps) };
  };
  return { live, seen, deps, env, current, objects, message, wake, lost, run };
}

const quiet = (t) => t.mock.method(console, "log", () => undefined);

test("a message is handed to Tex on that run's own grant, bound as the bot, and the grant is Tex's to end", async (t) => {
  const said = quiet(t);
  const w = gateway();
  const earlier = await w.run();
  assert.equal((await w.message()).answer, "taken");
  const [call] = w.seen.told;
  assert.equal(call.bot, "ledger");
  assert.deepEqual(call.grants, [hashOf(call.grantToken)]);
  assert.equal(JSON.stringify([...w.seen.kept]).includes("hello") || JSON.stringify([...w.seen.kept]).includes(call.grantToken), false);
  assert.deepEqual(call.message, { type: "mail", urgent: true, from: "@nora", text: "hello" });
  assert.equal(call.session.workspaceId, WS);
  assert.equal(call.session.actorClientId, "context_bot_runner_ledger");
  assert.equal(JSON.stringify(call.session).includes(call.grantToken), false);
  assert.deepEqual(w.seen.bound, [{ bot: "ledger", name: "Ledger" }]);
  assert.equal(w.seen.asked.at(-1).onTex, true);
  assert.deepEqual([...w.live.keys()], [earlier.hash, call.grants[0]], "an earlier run goes on");
  const logged = said.mock.calls.map((each) => each.arguments[0]).join("\n");
  for (const secret of [call.grantToken, call.grants[0], "hello", PATH]) assert.equal(logged.includes(secret), false);
});

test("any answer but a plain yes to both ends that one grant, by its hash", async (t) => {
  quiet(t);
  const never = () => new Promise(() => {});
  const cases = [
    [async () => ({ taken: true, keeps: false }), "taken"],
    [async () => ({ taken: true }), "taken"],
    [async () => ({ taken: false, keeps: true }), "not_taken"],
    [async () => ({ taken: "yes", keeps: "yes" }), "not_taken"],
    [async () => ({ taken: false, keeps: false, why: "paused" }), "not_taken"],
    [async () => ({ taken: false, keeps: false, why: "daily_limit", until: 5000 }), "not_taken"],
    [async () => ({ taken: false, keeps: false, why: "off" }), "today"],
    [async () => ({ taken: false, keeps: false, why: "runner" }), "today"],
    [async () => null, "not_taken"],
    [async () => { throw new TypeError("no such method"); }, "not_taken"],
    [never, "not_taken"],
  ];
  for (const [tex, expected] of cases) {
    const w = gateway({ tex });
    const earlier = await w.run();
    assert.equal((await w.message()).answer, expected);
    assert.deepEqual(w.seen.ended, [w.seen.told[0].grants], "the end names its grant");
    assert.deepEqual([...w.live.keys()], [earlier.hash]);
    assert.equal(w.seen.kept.size, expected === "taken" ? 1 : 0, "what Tex did not take is not Tex's to lose");
  }
  assert.deepEqual(readBotRunAnswer({ taken: true, keeps: true, why: "x\ny" }), { taken: true, keeps: true, why: null });
  assert.deepEqual(readBotRunAnswer({ taken: false, keeps: false, why: "daily_limit", until: 5000 }), { taken: false, keeps: false, why: "daily_limit", until: 5000 });
  for (const until of ["5000", -1, 1.5, undefined]) assert.deepEqual(readBotRunAnswer({ taken: false, why: "daily_limit", until }), { taken: false, keeps: false, why: "daily_limit" });
  for (const limit of ["daily_cap", "bot_limit"]) assert.equal(readBotRunAnswer({ taken: false, why: "daily_limit", limit }).limit, limit);
  for (const other of [{ taken: false, why: "daily_limit", limit: "mine" }, { taken: false, why: "busy", limit: "bot_limit", until: 5000 }, { taken: true, why: "daily_limit", limit: "bot_limit", until: 5000 }]) {
    const read = readBotRunAnswer(other);
    assert.equal("limit" in read || "until" in read, false, JSON.stringify(other));
  }
});

test("off for the bot's person, or in Tex, is today's path, with nothing minted and nothing told", async (t) => {
  quiet(t);
  const person = gateway({ off: true });
  assert.equal((await person.message()).answer, "today");
  assert.equal(person.live.size + person.seen.told.length + person.seen.ended.length, 0);
  const tex = gateway({ wired: async () => ({ on: false }) });
  assert.equal((await tex.message()).answer, "today");
  assert.equal(tex.seen.asked.length, 0);
  // A control plane from before this knows no `onTex`: the session's own flags still decide, and the grant ends.
  const older = gateway({ flags: [] });
  assert.equal((await older.message()).answer, "today");
  assert.equal(older.live.size + older.seen.told.length, 0);
  const unreachable = gateway({ wired: async () => { throw new Error("lost"); } });
  assert.equal((await unreachable.message()).answer, "not_taken");
});

test("the card is read again as the bot's person: another's bot, a moved-back one, a paused one or an unbound one reaches nothing", async (t) => {
  quiet(t);
  const cases = [
    [{ card: { mine: false, owner: "@ana" } }, "not_taken"],
    [{ card: { props: { system: "runner" } } }, "today"],
    [{ card: { props: {} } }, "today"],
    // Another engine, or held to the person's computers: the box's, until Tex runs those.
    [{ card: { props: { system: "tex" } } }, "today"],
    [{ card: { props: { system: "tex", harness: "claude-code", runs_on: "cloudflare" } } }, "today"],
    [{ card: { props: { system: "tex", harness: "pi", only_my_computers: "on" } } }, "today"],
    [{ card: { props: { system: "tex", harness: "pi", paused: "true" } } }, "taken"],
    [{ bound: { error: "refused" } }, "not_taken"],
  ];
  for (const [options, expected] of cases) {
    const w = gateway(options);
    assert.equal((await w.message()).answer, expected, JSON.stringify(options));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(w.seen.told.length, 0);
    assert.equal(w.live.size, 0);
  }
  const w = gateway();
  assert.equal((await w.message({ owner: "@stranger" })).answer, "not_taken");
  for (const bad of [{ workspaceId: "../x" }, { bot: "Ledger" }, { owner: "a b" }, { message: null }]) assert.equal((await w.message(bad)).status, 400);
});

test("a helper this bot's run started wakes it on a fresh grant, hours after the run's own grant ended", async (t) => {
  const said = quiet(t);
  const w = gateway();
  const space = await objectOf(WS);
  w.objects.set(WS, space);
  const run = await w.run();
  assert.deepEqual((await run.says({ op: "started", helper: "t-3" })).structuredContent, { ok: true });
  w.live.clear();
  const ask = { workspaceId: WS, botId: space.botId, helper: "t-3", run: run.hash };
  const { grant } = await w.wake(ask);
  assert.equal(grant.bot, "ledger");
  assert.equal(grant.workspaceId, WS);
  assert.equal(grant.grant, hashOf(grant.accessToken));
  assert.equal(w.live.get(grant.grant).userId, "u_nora");
  assert.equal(grant.session.actorClientId, "context_bot_runner_ledger");
  assert.deepEqual(w.seen.bound, [{ bot: "ledger", name: "Ledger" }]);
  // The object holds ids and the hash, never a token.
  const kept = JSON.stringify(space.store.sql.exec("SELECT * FROM ws_tex_helpers").toArray());
  assert.equal(kept.includes(run.token), false);
  assert.equal(said.mock.calls.map((each) => each.arguments[0]).join("\n").includes(grant.accessToken), false);
  // One wake for one helper: the same ask again gets nothing, and leaves nothing live.
  const live = [...w.live.keys()];
  assert.deepEqual(await w.wake(ask), { status: 200, grant: null });
  assert.deepEqual([...w.live.keys()], live);
  // Settled: it wakes nobody, and settling twice is fine.
  const next = await w.run();
  ask.run = next.hash;
  assert.equal((await next.says({ op: "started", helper: "t-3" })).structuredContent.ok, true);
  for (let i = 0; i < 2; i += 1) assert.deepEqual((await next.says({ op: "settled", helper: "t-3" })).structuredContent, { ok: true });
  assert.deepEqual(await w.wake(ask), { status: 200, grant: null });
});

test("ATTACK: another workspace's bot, a helper nobody started, another run's hash and another bot's id are each refused alike", async (t) => {
  quiet(t);
  const w = gateway();
  const crew = await objectOf(WS);
  const other = await objectOf(OTHER);
  w.objects.set(WS, crew).set(OTHER, other);
  const run = await w.run();
  await run.says({ op: "started", helper: "t-3" });
  const theirs = await w.run(OTHER);
  await theirs.says({ op: "started", helper: "t-9" });
  const minted = w.seen.asked.length;
  const good = { workspaceId: WS, botId: crew.botId, helper: "t-3", run: run.hash };
  const attacks = [
    { ...good, workspaceId: OTHER },
    { ...good, workspaceId: "ws_nowhere" },
    { ...good, helper: "t-4" },
    { ...good, helper: "t-9" },
    { ...good, helper: "t-9", run: theirs.hash },
    { ...good, run: theirs.hash },
    { ...good, run: "0".repeat(64) },
    { ...good, botId: "0199a000-0000-7000-8000-000000000099" },
  ];
  for (const attack of attacks) assert.deepEqual(await w.wake(attack), { status: 200, grant: null }, JSON.stringify(attack));
  assert.equal(w.seen.asked.length, minted, "nothing was minted for any of them");
  assert.notEqual((await w.wake(good)).grant, null, "the honest ask still works");
  for (const bad of [{}, { ...good, extra: 1 }, { ...good, run: undefined }, { ...good, run: "short" }, { ...good, helper: "a b" }, { ...good, workspaceId: "../x" }, []]) {
    assert.equal(readWakeCall(bad), null);
    assert.equal((await w.wake(bad)).status, 400);
  }
});

test("ATTACK: only a bot's own live run says it started a helper, and never for another bot", async (t) => {
  quiet(t);
  const w = gateway();
  const space = await objectOf(WS);
  w.objects.set(WS, space);
  const run = await w.run();
  const started = { op: "started", helper: "t-1" };
  const refusedAs = [
    { ...run.session, actorClientId: "context_console" },
    { ...run.session, actorClientId: "context_texts" },
    { ...run.session, actorClientId: "x_context_bot_runner_ledger" },
    { ...run.session, scopes: ["context:read"] },
    { ...run.session, flags: [] },
    { ...run.session, actorUserId: undefined },
  ];
  for (const as of refusedAs) assert.equal((await run.says(started, as)).isError, true, JSON.stringify(as));
  for (const args of [{ ...started, bot: "ledger" }, { ...started, run: "0".repeat(64) }, { op: "find", helper: "t-1" }, { op: "started" }, null]) assert.equal((await run.says(args)).isError, true);
  // A run of a bot with no card here on Tex's system keeps nothing.
  assert.deepEqual((await (await w.run(WS, "hermes")).says(started)).structuredContent, { ok: false });
  assert.equal(space.store.sql.exec("SELECT * FROM ws_tex_helpers").toArray().length, 0);
  // A model can't reach it: through every client's way in it is an unknown tool.
  assert.equal((await callToolForSession({ name: "tex_bot_helper", arguments: started }, { actor: {} }, run.session).catch(() => ({ isError: true }))).isError, true);
});

test("a wake is refused, and its grant ended, once the bot is somebody else's, moved back, paused or off", async (t) => {
  quiet(t);
  const start = async (options = {}) => {
    const w = gateway(options);
    const space = await objectOf(WS);
    w.objects.set(WS, space);
    const run = await w.run();
    await run.says({ op: "started", helper: "t-3" });
    w.live.clear();
    return { w, space, ask: { workspaceId: WS, botId: space.botId, helper: "t-3", run: run.hash } };
  };
  // The card now names another person, who is a live member with a grant of their own.
  const handed = await start({ users: { nora: "u_nora", ana: "u_ana" } });
  await handed.space.put(1, PATH, cardText({ belongs_to: '"@ana"' }), 3);
  handed.w.current.owner = "@ana";
  assert.deepEqual(await handed.w.wake(handed.ask), { status: 200, grant: null });
  assert.equal(handed.w.live.size, 0);
  assert.equal(handed.w.seen.asked.at(-1).owner, "@ana", "refused for the run's person, past the card");
  // Moved back on the card the object holds.
  const back = await start();
  await back.space.put(1, PATH, cardText({ system: "runner" }), 3);
  assert.deepEqual(await back.w.wake(back.ask), { status: 200, grant: null });
  // Paused, or another card, as the person reads it.
  for (const change of [{ props: { system: "tex", harness: "pi", paused: "true" } }, { path: "bots/nora/other/about.md" }]) {
    const each = await start();
    Object.assign(each.w.current, change);
    assert.deepEqual(await each.w.wake(each.ask), { status: 200, grant: null });
    assert.equal(each.w.live.size, 0);
  }
  // The person left the workspace, so the control plane mints nothing.
  const left = await start();
  delete left.w.deps.controlPlane.botRunGrant;
  left.w.deps.controlPlane.botRunGrant = async () => ({ grant: null });
  assert.deepEqual(await left.w.wake(left.ask), { status: 200, grant: null });
});

test("two asks at once for one helper give one grant, and the other's is ended", async (t) => {
  quiet(t);
  const w = gateway();
  const space = await objectOf(WS);
  w.objects.set(WS, space);
  const run = await w.run();
  await run.says({ op: "started", helper: "t-3" });
  w.live.clear();
  const ask = { workspaceId: WS, botId: space.botId, helper: "t-3", run: run.hash };
  const grants = (await Promise.all([w.wake(ask), w.wake(ask)])).map((each) => each.grant).filter((each) => each !== null);
  assert.equal(grants.length, 1);
  assert.deepEqual([...w.live.keys()], [grants[0].grant]);
});

test("a message that arrives while the box finishes a run from before the move is held, then goes to Tex alone", async (t) => {
  quiet(t);
  const w = gateway();
  const paths = [];
  let state = "running";
  w.env.BOT_RUNNER = { fetch: async (url) => (paths.push(new URL(url).pathname), state === null ? new Response("", { status: 500 }) : Response.json({ state })) };
  for (const each of ["running", "finishing", null]) {
    state = each;
    assert.equal((await w.message()).answer, "not_taken", String(each));
  }
  assert.equal(w.seen.told.length + w.seen.asked.length, 0, "nothing told, nothing minted");
  for (const each of ["idle", "waiting", "paused"]) {
    state = each;
    assert.equal((await w.message()).answer, "taken", each);
  }
  assert.equal(w.seen.told.length, 3);
  assert.deepEqual([...new Set(paths)], ["/status"], "the box is only asked, never handed the message");
});

test("a renamed bot is still woken by its helper, and a bot that took its old name is not", async (t) => {
  quiet(t);
  const w = gateway();
  const space = await objectOf(WS);
  w.objects.set(WS, space);
  const run = await w.run();
  await run.says({ op: "started", helper: "t-3" });
  const moved = "bots/nora/books/about.md";
  await space.put(1, moved, cardText({ holder: "Books", mail_name: "books" }), 3);
  const taker = await space.put(2, PATH, cardText(), 3);
  Object.assign(w.current, { path: moved, name: "Books" });
  assert.equal((await w.wake({ workspaceId: WS, botId: space.botId, helper: "t-3", run: run.hash })).grant.bot, "books");
  // The same person's own other bot, its card in order: only the bot whose run started the helper is woken by it.
  Object.assign(w.current, { path: PATH, name: "Ledger" });
  assert.deepEqual(await w.wake({ workspaceId: WS, botId: taker, helper: "t-3", run: run.hash }), { status: 200, grant: null });
});

test("a helper nobody settled is forgotten after seven days", async (t) => {
  quiet(t);
  let clock = 1_000_000;
  const w = gateway();
  const space = await objectOf(WS, { now: () => clock });
  w.objects.set(WS, space);
  const run = await w.run();
  await run.says({ op: "started", helper: "t-3" });
  const ask = { workspaceId: WS, botId: space.botId, helper: "t-3", run: run.hash };
  const soon = { ...ask, helper: "t-4" };
  await run.says({ op: "started", helper: "t-4" });
  clock += BOT_HELPER_TTL_MS - 1;
  assert.notEqual((await w.wake(soon)).grant, null);
  clock += 1;
  assert.equal((await w.wake(ask)).grant, null);
});

test("an object with no way to the gate says so, and tells neither Tex nor the box; every other bot is told as before", async (t) => {
  const said = t.mock.method(console, "log", () => undefined);
  const told = [];
  const today = (message) => (told.push(message.bot), Promise.resolve({ ok: true, status: 200 }));
  const card = (system) => ({ props: { system, harness: "pi", belongs_to: "@nora" } });
  for (const gate of [undefined, null, {}]) {
    const tell = (system) => texFirst({ gate, workspaceId: () => WS, cardOfMail: () => card(system), clear: (message) => message }, today)({ bot: "ledger", from: "@ada", text: "hello" });
    assert.deepEqual(await tell("tex"), { ok: false, status: 0 });
    assert.deepEqual(await tell("runner"), { ok: true, status: 200 });
  }
  assert.equal(told.length, 3);
  const lines = said.mock.calls.map((call) => String(call.arguments[0])).filter((line) => line.includes("tex_bot_gate_missing"));
  assert.equal(lines.length, 3);
  assert.equal(lines.join().includes("hello"), false);
});

/** A workspace whose object hands its bot's mail to Tex through the real gate, and hears what Tex lost. */
async function lossy(t, tex) {
  quiet(t);
  const hooked = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    if (String(url).endsWith("/gateway/bots/mail")) hooked.push(url);
    return Response.json({ ok: true, status: 200 });
  });
  const w = gateway(tex === undefined ? {} : { tex });
  const TexBotGate = { fetch: async (_url, init) => await serveTexBotMessage(new Request("https://tex-bots/message", init), w.env, w.deps) };
  const space = await objectOf(WS, { exports: { TexBotGate } });
  w.objects.set(WS, space);
  const id = "0199a000-0000-7000-8000-0000000000a1";
  const text = mail.appendMail("", { from: "@ada", text: "Please check.", at: new Date().toISOString() }).changes.map((change) => change.insert).join("");
  await space.call("ws.create", { path: "bots/nora/ledger/mail/ada.md", noteId: id, key: `notes/${id}.md`, text, tier: "team", at: 5 });
  await space.settle();
  const rows = () => space.store.sql.exec("SELECT * FROM ws_tex_given ORDER BY at, rowid").toArray();
  const sign = (handle = "@nora") => space.store.botStates.signOf(space.store.areaRoutines.bots.cardOfMail("ledger"), { judge: { sees: () => true }, handles: [handle] });
  const report = (run, acted, over = {}) => w.lost({ workspaceId: WS, botId: space.botId, lost: [{ run, acted }], ...over });
  return { w, space, rows, sign, report, hooked, told: w.seen.told };
}

test("a turn lost before it changed anything is delivered once more on a fresh grant, and a second loss is shown to a person", async (t) => {
  const { w, space, rows, sign, report, hooked, told } = await lossy(t);
  assert.equal(told.length, 1);
  const first = told[0].grants[0];
  const row = JSON.stringify(rows());
  assert.equal(row.includes("Please check") || row.includes(told[0].grantToken), false, "ids and where the message is, never its words or a token");
  assert.equal(await report(first, false), 200);
  assert.equal(told.length, 2);
  const second = told[1].grants[0];
  assert.notEqual(second, first);
  assert.deepEqual([told[1].message.note, told[1].message.from, told[1].message.type, told[1].message.urgent], [told[0].message.note, "@ada", "mail", true]);
  assert.deepEqual([...w.live.keys()], [second], "the lost run's grant is over");
  assert.equal(hooked.length, 0);
  // The same report again, and then said to have acted after all: nothing more is delivered.
  for (const acted of [false, false, true]) assert.equal(await report(first, acted), 200);
  // The object restarted once Tex had it and before it wrote so: the second hand-over's own row says it went.
  space.store.sql.exec("UPDATE ws_tex_given SET state = 'given' WHERE run = ?", first);
  assert.equal(await report(first, false), 200);
  assert.equal(told.length, 2);
  assert.equal(sign().word, undefined);
  assert.equal(await report(second, false), 200);
  assert.equal(told.length, 2);
  assert.equal(sign().word, "stopped");
  assert.equal(sign().why.kind, "stopped");
  assert.equal(sign("@ada").why, undefined, "why is for the bot's own person");
});

test("a turn lost after it asked a changing tool is never repeated: a person sees it stopped", async (t) => {
  const { w, sign, report, told } = await lossy(t);
  assert.equal(sign().word, undefined);
  for (let i = 0; i < 2; i += 1) assert.equal(await report(told[0].grants[0], true), 200);
  assert.equal(await report(told[0].grants[0], false), 200);
  assert.equal(told.length, 1);
  assert.equal(w.live.size, 0);
  assert.equal(sign().word, "stopped");
});

test("a lost turn that can't be handed over again yet is told to come back, and still goes only once", async (t) => {
  let up = true;
  const { rows, report, told } = await lossy(t, async () => (up ? { taken: true, keeps: false } : { taken: false, keeps: false, why: "unreachable" }));
  const first = told[0].grants[0];
  up = false;
  for (let i = 0; i < 2; i += 1) assert.equal(await report(first, false), 503);
  assert.equal(rows().length, 1);
  up = true;
  const before = told.length;
  assert.deepEqual((await Promise.all([report(first, false), report(first, false)])).sort(), [200, 503], "two reports at once deliver it once");
  assert.equal(await report(first, false), 200);
  assert.equal(told.length, before + 1);
});

test("a bot moved back while its turn was lost gets the message the way it went before", async (t) => {
  const { space, report, hooked, told } = await lossy(t);
  await space.put(1, PATH, cardText({ system: "runner" }), 3);
  assert.equal(await report(told[0].grants[0], false), 200);
  assert.equal(told.length, 1);
  assert.equal(hooked.length, 1);
});

test("ATTACK: a report delivers, ends and marks nothing for a run, a bot or a workspace that is not its own", async (t) => {
  const { w, space, sign, report, told } = await lossy(t);
  const run = told[0].grants[0];
  const other = await objectOf(OTHER);
  w.objects.set(OTHER, other);
  const ended = w.seen.ended.length;
  for (const over of [{ workspaceId: OTHER }, { workspaceId: OTHER, botId: other.botId }, { botId: "0199a000-0000-7000-8000-000000000099" }]) {
    for (const acted of [true, false]) assert.equal(await report(run, acted, over), 200, "answered like any other");
  }
  assert.equal(await report("0".repeat(64), true), 200);
  assert.equal(told.length, 1);
  assert.equal(w.seen.ended.length, ended);
  assert.equal(w.live.has(run), true, "the run goes on");
  assert.equal(sign().word, undefined);
  const good = { workspaceId: WS, botId: space.botId, lost: [{ run, acted: true }] };
  for (const each of [{ run, acted: true }, { run, acted: false, limit: "daily_cap" }, { run, acted: true, limit: "bot_limit", until: 5000 }]) assert.deepEqual(readLostCall({ ...good, lost: [each] }).lost, [each]);
  for (const part of [{ limit: "mine" }, { limit: null }, { until: 5000 }, { limit: "bot_limit", until: "5000" }, { limit: "bot_limit", until: -1 }]) assert.equal(readLostCall({ ...good, lost: [{ run, acted: true, ...part }] }), null, JSON.stringify(part));
  for (const bad of [{}, { ...good, extra: 1 }, { ...good, lost: [] }, { ...good, lost: [{ run }] }, { ...good, lost: [{ run, acted: "no" }] }, { ...good, lost: [{ run, acted: true, bot: "x" }] }, { ...good, lost: Array(21).fill({ run, acted: true }) }, { ...good, workspaceId: "../x" }]) {
    assert.equal(readLostCall(bad), null);
    assert.equal(await w.lost(bad), 400);
  }
});

test("a woken bot's lost turn wakes it once more", async (t) => {
  const { w, space, report, told } = await lossy(t);
  const run = await w.run();
  await run.says({ op: "started", helper: "t-3" });
  const { grant } = await w.wake({ workspaceId: WS, botId: space.botId, helper: "t-3", run: run.hash });
  assert.equal(await report(grant.grant, false), 200);
  assert.equal(w.live.has(grant.grant), false);
  assert.deepEqual(told.at(-1).message, { type: "wake", urgent: true });
});

test("a hand-over that can't be written down is not made, so none is lost without a trace", async (t) => {
  quiet(t);
  const w = gateway();
  w.deps.openWorkspace = () => ({ texGiven: async () => { throw new Error("busy"); } });
  assert.equal((await w.message()).answer, "not_taken");
  assert.equal(w.seen.told.length + w.live.size, 0);
});

test("the wake and lost paths are on the door without a token, for production's Worker alone", async () => {
  for (const path of [BOT_WAKE_PATH, BOT_LOST_PATH]) {
    const ask = () => new Request(`https://tex-mcp${path}`, { method: "POST", body: "{}" });
    assert.equal((await serveTexMcp(ask(), {}, null)).status, 400, "its own refusal of an empty ask");
    assert.equal((await serveTexMcp(ask(), {}, null, { deployment: TEX_STAGING_DEPLOYMENT })).status, 403);
  }
  assert.equal((await serveTexMcp(new Request("https://tex-mcp/tex-mcp/action", { method: "POST", body: "{}" }), {}, null)).status, 401);
});

test("the box starts nothing for a bot Tex runs, waits when Tex can't be asked, and runs any other engine as today", async (t) => {
  quiet(t);
  const start = async ({ harness = "pi", ...options }) => {
    const w = gateway({ card: { props: { system: "tex", runs_on: "cloudflare", harness, billing: "subscription", model: "claude-sonnet-5-5", daily_limit: "10" } }, ...options });
    const deps = { ...w.deps, openKey: async () => ({ billing: "subscription", token: "sk-ant-oat01-" + "b".repeat(40) }), callTool: async () => ({ content: [] }), extraSecrets: async () => [] };
    const response = await serveRunnerGate(new Request("https://gate/runner/start", { method: "POST", body: JSON.stringify({ workspaceId: WS, bot: "ledger", owner: "@nora", spentUsd: 0, raisedUsd: 0, inject: true }) }), w.env, deps);
    return { w, body: await response.json() };
  };
  const held = await start({});
  assert.equal(held.body.skip, "on tex");
  assert.equal(held.w.live.size, 0);
  assert.deepEqual(held.w.seen.wired, [{ run: "bot", staff: false }]);
  assert.equal((await start({ wired: async () => { throw new Error("lost"); } })).body.skip, "workspace busy");
  // Off either way, a card on our own models reads as it did: the box has never run those.
  assert.equal((await start({ flags: [] })).body.skip, "self-hosted");
  assert.equal((await start({ wired: async () => ({ on: false }) })).body.skip, "self-hosted");
  const box = await start({ harness: "claude-code" });
  assert.equal(box.body.run.model, "claude-sonnet-5-5", "Tex runs no other engine yet, so this one is still the box's");
  assert.equal(box.w.seen.wired.length, 0);
});

/** `texFirst` alone, with a fake gate and today's path. */
function first(lines, answer) {
  const asked = [];
  const went = [];
  const gate = { fetch: async (_url, init) => (asked.push(JSON.parse(init.body)), answer === "lost" ? Promise.reject(new Error("lost")) : Response.json({ answer })) };
  const card = lines === null ? null : { path: PATH, slug: "ledger", ownerFolder: "nora", props: { holder: "Ledger", belongs_to: "@nora", harness: "pi", ...lines } };
  const tell = texFirst({ gate, workspaceId: () => WS, cardOfMail: () => card, clear: ({ text: _text, ...rest }) => rest }, (message) => (went.push(message), "today's answer"));
  return { tell, asked, went };
}

test("a bot without system: tex, or on any engine but our own models, never leaves today's path, in the same turn and with the same answer", () => {
  const message = { bot: "ledger", from: "@nora", note: "n.md", text: "words" };
  for (const lines of [null, {}, { system: "runner" }, { system: "text" }, { system: ["tex"] }, { system: null, runs_on: "cloudflare", harness: "pi" }, { system: "tex", harness: null }, { system: "tex", harness: "claude-code", runs_on: "cloudflare" }, { system: "tex", harness: "codex", runs_on: "computer" }, { system: "tex", only_my_computers: "on" }]) {
    const w = first(lines, "taken");
    assert.equal(w.tell(message), "today's answer", JSON.stringify(lines));
    assert.equal(w.asked.length, 0);
    assert.equal(w.went[0], message);
  }
});

test("a Tex bot's message goes to one side only, with the words its bot may read and no others", async () => {
  const message = { bot: "ledger", from: "@nora", note: "n.md", text: "words" };
  const taken = first({ system: "tex" }, "taken");
  assert.deepEqual(await taken.tell(message), { ok: true, status: 200 });
  assert.equal(taken.went.length, 0);
  assert.deepEqual(taken.asked, [{ workspaceId: WS, bot: "ledger", owner: "@nora", botName: "Ledger", message: { type: "mail", note: "n.md", from: "@nora", urgent: true } }]);
  const today = first({ system: "tex" }, "today");
  assert.equal(await today.tell(message), "today's answer");
  // Lost on the way: Tex may have it, so the box does not get it too. It is told again later.
  for (const answer of ["lost", "not_taken", "nonsense"]) {
    const w = first({ system: "tex" }, answer);
    assert.deepEqual(await w.tell(message), { ok: false, status: 0 });
    assert.equal(w.went.length, 0);
  }
  assert.equal(messageOf({ type: "mail", text: "x".repeat(5000) }).text.length, 4000);
});

test("through the real workspace object: new mail for a Tex bot reaches the gateway's own entrypoint, and no webhook", async (t) => {
  quiet(t);
  const hooked = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).endsWith("/gateway/bots/mail")) hooked.push(JSON.parse(init.body));
    return Response.json({ ok: true, status: 200 });
  });
  const line = () => mail.appendMail("", { from: "@ada", text: "Please check.", at: new Date().toISOString() }).changes.map((change) => change.insert).join("");
  for (const [lines, answer, toTex, toHook] of [[{}, "taken", 1, 0], [{}, "today", 1, 1], [{ system: null }, "taken", 0, 1]]) {
    const asked = [];
    hooked.length = 0;
    const space = await objectOf(WS, { lines, exports: { TexBotGate: { fetch: async (_url, init) => (asked.push(JSON.parse(init.body)), Response.json({ answer })) } } });
    const id = "0199a000-0000-7000-8000-0000000000a1";
    const made = await space.call("ws.create", { path: "bots/nora/ledger/mail/ada.md", noteId: id, key: `notes/${id}.md`, text: line(), tier: "team", at: 5 });
    assert.equal(made.adopted, true, JSON.stringify(made));
    await space.settle();
    assert.equal(asked.length, toTex, JSON.stringify([lines, answer]));
    assert.equal(hooked.length, toHook, JSON.stringify([lines, answer]));
    if (toTex === 1) assert.deepEqual([asked[0].workspaceId, asked[0].bot, asked[0].owner, asked[0].message.note], [WS, "ledger", "@nora", "bots/nora/ledger/mail/ada.md"]);
  }
});
