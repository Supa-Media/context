/**
 * `bot_run` for a bot on Tex's side (`src/botRunner/texSide.js`, SUPA-367): moving it over and back, and its work list,
 * through the app's route and the MCP door. The attacks: somebody else's bot, a bot moving itself or approving its own
 * work, a flag that is off, and a list that names what it should not.
 *
 * Sabotage record (2026-12-24, temporary local edits, reverted): letting any connection act fails "only the owner's
 * own connection moves a bot"; no flag check fails "the way back is open with the flag off"; the "tex" place outside
 * a personal workspace fails "a person with no bot signs their own Tex's environment in".
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { askOfBody, runAct } from "../src/botRunner/appRoute.js";
import { runnerCard } from "../src/botRunner/cards.js";
import { forgetPlaces, personPlace } from "../src/botRunner/texBotCard.js";
import { callTool } from "../src/tools/dispatch.js";
import { card, FLAGS, NORA, sessionOf, world, WS } from "./texBotWorld.mjs";

const PATH = "bots/nora/ledger/about.md";
beforeEach(forgetPlaces);

/** Nora's own connection from an AI app that is bound to no bot. */
const own = (over = {}) => sessionOf({ actorClientId: "mcp_client", ...over });
const mcp = async (w, session, botRun, name) => {
  const result = await callTool("set_area", { bot_run: botRun }, w.as(session, name), session.scope, { session });
  const text = result.content.map((part) => part.text).join("\n");
  return result.isError ? { refused: text } : JSON.parse(text);
};
const LIST = { threads: [{ id: "t-1", name: "Fix the login", state: "review", startedAt: 5, steps: [], secret: "never" }] };

test("a move writes the card's system line and nothing else, and comes back", async () => {
  const before = card({ system: null });
  const w = await world({ notes: { [PATH]: before } });
  const over = await mcp(w, own(), { op: "move", bot: "ledger", to: "tex" });
  assert.deepEqual([over.changed, over.system, over.choice.place], [true, "tex", "box"]);
  assert.match(over.next, /Tex runs no bot in a cloud box/, "a bot on Claude Code stays with the runner, and is told so");
  assert.equal((await w.read(PATH)).trim(), before.replace("\n---\n\n", "\nsystem: tex\n---\n\n").trim());
  assert.equal((await mcp(w, own(), { op: "move", bot: "ledger", to: "tex" })).changed, false, "asked twice, written once");
  assert.equal((await mcp(w, own(), { op: "move", bot: "ledger", to: "runner" })).system, "runner");
  assert.equal((await w.read(PATH)).trim(), before.replace("\n---\n\n", "\nsystem: runner\n---\n\n").trim());
});

test("a bot on our own models is on Tex from its next run", async () => {
  const w = await world({ notes: { [PATH]: card({ system: "runner", harness: "pi" }) } });
  const over = await mcp(w, own(), { op: "move", bot: "ledger", to: "tex" });
  assert.equal(over.choice.place, "worker");
  assert.match(over.next, /takes it back/);
});

test("the way back to the runner is open to a person with no flag at all, and so is the way over", async () => {
  const w = await world();
  const session = own({ flags: [] });
  assert.equal((await mcp(w, session, { op: "move", bot: "ledger", to: "runner" })).system, "runner");
  assert.match(await w.read(PATH), /^system: runner$/m);
  assert.equal((await mcp(w, session, { op: "move", bot: "ledger", to: "tex" })).system, "tex");
  assert.match(await w.read(PATH), /^system: tex$/m);
});

test("a bot Context doesn't run can't be moved to Tex", async () => {
  const w = await world({ notes: { [PATH]: card({ system: null, runs_on: "self-hosted" }) } });
  assert.match((await mcp(w, own(), { op: "move", bot: "ledger", to: "tex" })).refused, /only run a bot Context runs/);
  assert.ok(!(await w.read(PATH)).includes("system:"));
});

test("only the owner's own connection moves a bot or acts on its work", async () => {
  const acts = [{ op: "move", bot: "ledger", to: "runner" }, { op: "work-act", bot: "ledger", id: "t-1", do: "stop" }, { op: "work-act", bot: "ledger", id: "t-1", do: "approve" }];
  const cases = [
    ["a connection bound as a bot", own(), { bots: [{ bot: "ledger", name: "Ledger" }] }],
    ["the bot's own run", own({ actorClientId: "context_bot_runner_ledger" }), {}],
    ["a group chat", own({ actorClientId: "context_texts_group", texChatId: "c1" }), {}],
    ["a read-only connection", own({ scopes: ["context:read"] }), {}],
  ];
  for (const [who, session, options] of cases) {
    const w = await world(options);
    const asked = [];
    w.store.env = { TEXTING: { botWork: async (body) => asked.push(body) } };
    for (const act of acts) assert.match((await mcp(w, session, act)).refused ?? "", /^refused/, `${who}: ${act.op}`);
    assert.deepEqual(asked, [], who);
    assert.match(await w.read(PATH), /system: tex/, who);
  }
  const w = await world();
  w.store.env = {};
  const session = own();
  for (const act of [...acts, { op: "work", bot: "ledger" }]) {
    const theirs = await mcp(w, session, { ...act, bot: "money" });
    assert.deepEqual(theirs, await mcp(w, session, { ...act, bot: "nobody" }), "hers or not there: one answer");
    assert.match(theirs.refused, /No bot of yours/);
  }
  // The app's own door takes the person alone, never another client that found the route.
  const [, status] = await runAct({ op: "move", bot: "ledger", to: "runner" }, w.as(session), session, {}, { consoleDoor: true });
  assert.equal(status, 409);
  const app = sessionOf({ actorClientId: "context_console" });
  assert.equal((await runAct({ op: "move", bot: "ledger", to: "runner" }, w.as(app), app, {}, { consoleDoor: true }))[0].system, "runner", "with no runner bound at all");
});

test("a group chat never reads a bot's work list, even where its session names the bot's owner", async () => {
  const w = await world();
  const asked = [];
  w.store.env = { TEXTING: { botWork: async (body) => (asked.push(body), { ok: true, list: LIST }) } };
  const ask = { op: "work", bot: "ledger" };
  assert.match((await mcp(w, own({ actorClientId: "context_texts_group", texChatId: "c1" }), ask)).refused ?? "", /^refused.*group chat/s);
  assert.deepEqual(asked, [], "Tex is never asked");
  assert.equal((await mcp(w, own(), ask)).threads.length, 1, "the owner's own connection reads it");
});

test("the work list is asked of Tex by ids alone and read as the contract reads it", async () => {
  const w = await world();
  const session = own();
  const asked = [];
  w.store.env = { TEXTING: { botWork: async (body) => (asked.push(body), { ok: true, list: LIST }) } };
  const { threads } = await mcp(w, session, { op: "work", bot: "ledger" });
  assert.deepEqual([threads.length, threads[0].id, threads[0].state, threads[0].secret], [1, "t-1", "review", undefined]);
  assert.equal((await mcp(w, session, { op: "work-act", bot: "ledger", id: "t-1", do: "answer", text: "  Use the blue one. " })).ok, true);
  await mcp(w, session, { op: "work-act", bot: "ledger", id: "t-1", do: "restart" });
  await mcp(w, session, { op: "work-act", bot: "ledger", id: "t-1", do: "approve" });
  const who = { workspaceId: WS, botId: `id:${PATH}`, bot: "ledger", owner: "@nora", person: NORA };
  assert.deepEqual(asked, [{ op: "list", ...who }, { op: "answer", ...who, id: "t-1", text: "Use the blue one." }, { op: "restart", ...who, id: "t-1" }, { op: "approve", ...who, id: "t-1" }]);
  assert.ok(!JSON.stringify(asked).includes(session.accessToken));
});

test("the work list says why, and never says done when it can't tell", async () => {
  const w = await world();
  const say = async (botWork, ask = { op: "work-act", bot: "ledger", id: "t-1", do: "stop" }) => {
    w.store.env = botWork === null ? {} : { TEXTING: { botWork } };
    return (await mcp(w, own(), ask)).refused;
  };
  assert.match(await say(async () => ({ ok: false, why: "no such thread" })), /No thread by that id/);
  assert.match(await say(async () => ({ ok: false, why: "not possible now" })), /can't be done to this thread/);
  for (const broken of [null, async () => { throw new Error("cat_secret"); }, async () => null, async () => ({ ok: true }), async () => ({ ok: false, why: "cat_secret" })]) {
    const words = await say(broken);
    assert.match(words, /couldn't be reached/);
    assert.ok(!words.includes("cat_secret"));
  }
  assert.match(await say(async () => { throw new Error("gone"); }), /may have been done/);
  w.store.noteIdAt = async () => null;
  assert.match(await say(async () => ({ ok: true, list: LIST })), /couldn't be reached/, "with no id there is no list to name");
  const runner = await world({ notes: { [PATH]: card({ system: "runner" }) } });
  assert.match((await mcp(runner, own(), { op: "work", bot: "ledger" })).refused, /doesn't run on Tex/);
});

test("a malformed ask is refused whole", () => {
  const good = [{ op: "move", bot: "ledger", to: "tex" }, { op: "work", bot: "ledger" }, { op: "work-act", bot: "ledger", id: "t-1", do: "restart", text: "again" }];
  for (const ask of good) assert.deepEqual(askOfBody(ask), ask);
  const bad = [
    { op: "move", bot: "ledger" },
    { op: "move", bot: "ledger", to: "mars" },
    { op: "move", bot: "ledger", to: "tex", owner: "@kim" },
    { op: "move", bot: "No Name", to: "tex" },
    { op: "work", bot: "ledger", id: "t-1" },
    { op: "work-act", bot: "ledger", do: "stop" },
    { op: "work-act", bot: "ledger", id: "t-1" },
    { op: "work-act", bot: "ledger", id: "t-1", do: "list" },
    { op: "work-act", bot: "ledger", id: "t-1", do: "approve", text: "ok" },
    { op: "work-act", bot: "ledger", id: "../t-1", do: "stop" },
    { op: "work-act", bot: "ledger", id: "t-1", do: "stop", text: "no" },
    { op: "work-act", bot: "ledger", id: "t-1", do: "answer" },
    { op: "work-act", bot: "ledger", id: "t-1", do: "answer", text: " " },
    { op: "work-act", bot: "ledger", id: "t-1", do: "answer", text: "x".repeat(4001) },
  ];
  for (const ask of bad) assert.equal(askOfBody(ask), null, JSON.stringify(ask).slice(0, 80));
});

test("a person with no bot signs their own Tex's environment in, in their personal workspace alone", async () => {
  const notes = { "bots/nora/environments/web.md": "---\nnetwork: allowlist\nhosts: [registry.npmjs.org]\n---\n" };
  const env = { CONTEXT_BOT_RUNNER: "on", BOT_RUNNER: { fetch: async () => Response.json({}) } };
  const ask = { op: "environment-status", bot: "tex", environment: "web" };
  const w = await world({ notes });
  const [body, status] = await runAct(ask, w.as(own()), own(), env);
  assert.deepEqual([status, body.environment], [200, "web"], JSON.stringify(body));
  const shared = own({ workspaceKind: "shared" });
  assert.equal((await runAct(ask, w.as(shared), shared, env))[1], 409);
  assert.equal((await runAct({ op: "status", bot: "tex" }, w.as(own()), own(), env))[0].run.state, "off", "it is no bot for anything else");
  // A real bot called tex keeps its name: its own person's checks answer, not this.
  const taken = await world({ notes: { ...notes, "bots/kim/tex/about.md": card({ owner: "kim", name: "tex", holder: "Tex" }) } });
  assert.equal((await runnerCard(taken.as(own()), "tex")).mine, false);
  assert.equal((await runAct(ask, taken.as(own()), own(), env))[1], 409);
  assert.equal(await personPlace(w.as(own(), null), own()), null);
});
