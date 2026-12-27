/**
 * `tex_bot` (`src/tools/texBot.js`, SUPA-367): a bot's settings, one more run's grant, and a run's end, for Tex's own
 * Worker. The attacks: somebody else's bot, another bot's run, a group chat's or an AI client's grant, a grant minted for
 * anybody but the caller, an end that would take every run down, and a card that changed since its place was kept.
 *
 * Sabotage record (2026-12-24, temporary local edits, reverted): trusting a kept place whoever owns the card now
 * fails "the second read lists nothing"; keeping somebody else's grant fails "a grant that is anybody else's"; an end
 * naming none fails "an end names its grants".
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { forgetPlaces } from "../src/botRunner/texBotCard.js";
import { sha256Hex } from "../src/controlPlane.js";
import { texMcpTestChatActionRefusal } from "../src/http/texMcpReadOnly.js";
import { texBotAction } from "../src/tools/texBot.js";
import { callToolForSession } from "../src/tools/session.js";
import { card, KIM, logged, NORA, runOf, sessionOf, world, WS } from "./texBotWorld.mjs";

const RUN_TOKEN = `cat_${"b".repeat(64)}`;
const HASH = "c".repeat(64);
beforeEach(forgetPlaces);

/** The control plane and the session its minted grant resolves to. */
function door({ minted = runOf("ledger", { accessToken: RUN_TOKEN }), store, bind = async () => ({ ok: true }), end = { status: "ended" } } = {}) {
  const calls = [];
  const controlPlane = {
    async botRunGrant(workspaceId, body) {
      calls.push(["grant", workspaceId, body]);
      return minted === null ? { grant: null } : { grant: { accessToken: RUN_TOKEN, grantId: "g2", expiresAt: 1234 } };
    },
    async botRunEnd(workspaceId, body) {
      calls.push(["end", workspaceId, body]);
      return end;
    },
  };
  const deps = { openStore: async () => store, resolve: async () => minted, attach: () => {}, bind, wait: async () => {} };
  return { calls, door: { env: {}, controlPlane }, deps };
}
const words = (result) => result.content.map((part) => part.text).join("\n");

test("a bot's settings are its card's lines, for its person and for its own run", async () => {
  const w = await world({ notes: { "bots/nora/ledger/about.md": card({ environment: "web", only_my_computers: "on", runs_on: "computer", computer: "any" }) } });
  for (const session of [sessionOf(), runOf("ledger")]) {
    const { structuredContent: said } = await texBotAction(w.as(session), session, { op: "settings", bot: "ledger" });
    assert.deepEqual(said, {
      bot: "ledger",
      botId: "id:bots/nora/ledger/about.md",
      name: "Ledger",
      owner: "@nora",
      path: "bots/nora/ledger/about.md",
      system: "tex",
      choice: { engine: "claude-code", place: "computer", computer: "any", onlyMine: true, source: "bot" },
      onlyMine: true,
      problems: [],
      environment: "web",
      paused: false,
      model: "claude-sonnet-5-5",
      helperLimit: 6,
    });
  }
});

test("a bot thinks with the model its card names, and never a smaller one where that can't run", async () => {
  const named = {
    "claude-opus-5-6": "claude-opus-5-6",
    "Claude-Haiku-5-5": "claude-haiku-5-5",
    "claude-fable-5-2": "claude-fable-5-2",
    // Another provider's: the Claude model of its size.
    "gpt-6-luna": "claude-haiku-5-5",
    "gpt-5.4": "claude-sonnet-5-5",
    "gpt-5.5": "claude-opus-5-5",
    "gpt-6.3-astra": "claude-opus-5-5",
    // Nobody's model: the default every bot has.
    "anthropic/../other": "claude-sonnet-5-5",
  };
  for (const [model, runs] of Object.entries(named)) {
    const w = await world({ notes: { "bots/nora/ledger/about.md": card({ harness: "pi", model }) } });
    assert.equal((await texBotAction(w.as(runOf("ledger")), runOf("ledger"), { op: "settings", bot: "ledger" })).structuredContent.model, runs, model);
  }
});

test("a bot runs as many threads at once as its card says, and the usual six when it says nothing it can", async () => {
  for (const [helper_limit, runs] of [["10", 10], ["20", 20], ["99", 6], ["many", 6]]) {
    const w = await world({ notes: { "bots/nora/ledger/about.md": card({ helper_limit }) } });
    assert.equal((await texBotAction(w.as(runOf("ledger")), runOf("ledger"), { op: "settings", bot: "ledger" })).structuredContent.helperLimit, runs, helper_limit);
  }
});

test("the second read lists nothing, and still sees every change", async () => {
  const w = await world();
  const session = sessionOf();
  const ask = async () => (await texBotAction(w.as(session), session, { op: "settings", bot: "ledger" })).structuredContent;
  const { lines } = await logged(ask);
  assert.match(lines.join("\n"), /"event":"tex_bot_settings".*"cached":false/);
  const listed = w.listings();
  const again = await logged(ask);
  assert.match(again.lines.join("\n"), /"cached":true/);
  assert.equal(w.listings(), listed, "a kept place asks for one note, not a listing");
  await w.base.put("bots/nora/ledger/about.md", card({ system: null, paused: "true" }));
  assert.deepEqual([(await ask()).system, (await ask()).paused], ["runner", true]);
  // Moved to another folder: found again. Handed to somebody else: gone, whatever was kept.
  await w.base.delete("bots/nora/ledger/about.md");
  await w.base.put("bots/nora/books/about.md", card());
  assert.equal((await ask()).path, "bots/nora/books/about.md");
  await w.base.put("bots/nora/books/about.md", card({ owner: "kim" }));
  assert.deepEqual(await ask(), { why: "no such bot" });
});

test("somebody else's bot and one that isn't there are the same answer, and an unread card is neither", async () => {
  const w = await world();
  const session = sessionOf();
  const theirs = await texBotAction(w.as(session), session, { op: "settings", bot: "money" });
  assert.deepEqual(theirs, await texBotAction(w.as(session), session, { op: "settings", bot: "nobody" }));
  assert.equal(theirs.isError, true);
  assert.ok(!JSON.stringify(theirs).includes("kim"));
  await texBotAction(w.as(session), session, { op: "settings", bot: "ledger" });
  w.store.get = async () => {
    throw new Error("busy");
  };
  assert.equal((await texBotAction(w.as(session), session, { op: "settings", bot: "ledger" })).structuredContent.why, "unread");
});

test("only the person's own texting grant and that bot's own run may ask", async () => {
  const w = await world();
  const refused = [
    runOf("money"),
    runOf("ledger", { helper: { name: "Helper" } }),
    runOf("ledger", { texChatId: "chat1" }),
    sessionOf({ actorClientId: "context_texts_group", texChatId: "chat1" }),
    sessionOf({ texChatId: "chat1" }),
    sessionOf({ actorClientId: "context_console" }),
    sessionOf({ actorClientId: "context_routines" }),
    sessionOf({ actorClientId: "mcp_some_client" }),
  ];
  for (const session of refused) {
    const d = door({ store: w.store });
    for (const args of [{ op: "settings", bot: "ledger" }, { op: "grant", bot: "ledger" }, { op: "end", bot: "ledger", grants: [HASH] }]) {
      const result = await texBotAction(w.as(session), session, args, d.door, d.deps);
      assert.equal(result.isError, true, `${session.actorClientId} ${args.op}`);
      assert.equal(result.structuredContent, undefined);
    }
    assert.deepEqual(d.calls, [], session.actorClientId);
  }
  // Another person's texting grant in the same workspace has no bot of Nora's.
  const kim = sessionOf({ actorUserId: KIM });
  assert.equal((await texBotAction(w.as(kim, "@kim"), kim, { op: "settings", bot: "ledger" })).structuredContent.why, "no such bot");
});

test("it is no tool: through /mcp nobody can call it", async () => {
  const w = await world();
  const session = sessionOf();
  const result = await callToolForSession({ name: "tex_bot", arguments: { op: "settings", bot: "ledger" } }, w.as(session), session);
  assert.equal(result.isError, true);
  assert.match(words(result), /unknown tool/);
});

test("a run whose session carries no handle finds its own card, unless two people's bots sign alike", async () => {
  const w = await world();
  const session = runOf("ledger");
  assert.equal((await texBotAction(w.as(session, null), session, { op: "settings", bot: "ledger" })).structuredContent.owner, "@nora");
  forgetPlaces();
  await w.base.put("bots/kim/ledger/about.md", card({ owner: "kim" }));
  assert.equal((await texBotAction(w.as(session, null), session, { op: "settings", bot: "ledger" })).structuredContent.why, "no such bot");
  // A texting grant with no handle is never given one from a card.
  const nameless = sessionOf();
  assert.equal((await texBotAction(w.as(nameless, null), nameless, { op: "settings", bot: "money" })).structuredContent.why, "no such bot");
});

test("a person's own lines come from their about note; none written chooses nothing, and unread is an error", async () => {
  const session = sessionOf();
  const empty = await world();
  const none = (await texBotAction(empty.as(session), session, { op: "settings" })).structuredContent;
  assert.deepEqual([none.bot, none.botId, none.system, none.choice, none.onlyMine, none.problems, none.helperLimit], [null, null, null, null, false, [], null]);
  const w = await world({ notes: { "tex/about.md": "---\nharness: claude-code\nruns_on: cloudflare\nenvironment: web\n---\n\nLikes short answers.\n" } });
  const said = (await texBotAction(w.as(session), session, { op: "settings" })).structuredContent;
  assert.deepEqual(said.choice, { engine: "claude-code", place: "box", computer: null, onlyMine: false, source: "person" });
  assert.equal(said.environment, "web");
  assert.ok(!JSON.stringify(said).includes("short answers"), "the note's words stay in the note");
  w.store.get = async () => {
    throw new Error("busy");
  };
  assert.equal((await texBotAction(w.as(session), session, { op: "settings" })).structuredContent.why, "unread");
  for (const other of [runOf("ledger"), sessionOf({ workspaceKind: "shared" }), sessionOf({ role: "editor" }), sessionOf({ actorClientId: "context_texts_group", texChatId: "c" })]) {
    assert.equal((await texBotAction(w.as(other), other, { op: "settings" })).isError, true);
  }
});

test("one more run's grant is minted for the caller's own bot, named by its hash, and the old one stays live", async () => {
  const w = await world();
  for (const session of [sessionOf(), runOf("ledger")]) {
    const d = door({ store: w.as(session) });
    const { answer, lines } = await logged(() => texBotAction(w.as(session), session, { op: "grant", bot: "ledger" }, d.door, d.deps));
    assert.deepEqual(answer.structuredContent, { accessToken: RUN_TOKEN, expiresAt: 1234, grant: await sha256Hex(RUN_TOKEN), workspaceId: WS });
    assert.deepEqual(d.calls, [["grant", WS, { owner: "@nora", bot: "ledger", botName: "Ledger" }]], "nothing was ended");
    assert.ok(!words(answer).includes(RUN_TOKEN) && !lines.join("\n").includes(RUN_TOKEN), "the token is in no words and no log");
  }
});

test("no grant is minted for a bot Tex does not run", async () => {
  const cases = [
    ["not on tex", { system: "runner" }],
    ["not on tex", { system: null }],
    ["not on tex", { system: "Texas" }],
    ["paused", { paused: "true" }],
  ];
  for (const [why, lines] of cases) {
    forgetPlaces();
    const w = await world({ notes: { "bots/nora/ledger/about.md": card(lines) } });
    const session = sessionOf();
    const d = door({ store: w.as(session) });
    const result = await texBotAction(w.as(session), session, { op: "grant", bot: "ledger" }, d.door, d.deps);
    assert.deepEqual([result.isError, result.structuredContent.why], [true, why], JSON.stringify(lines));
    assert.deepEqual(d.calls, []);
  }
  const w = await world();
  const session = sessionOf();
  const d = door({ store: w.as(session) });
  assert.equal((await texBotAction(w.as(session), session, { op: "grant", bot: "money" }, d.door, d.deps)).structuredContent.why, "no such bot");
  const reader = sessionOf({ scopes: ["context:read"] });
  assert.equal((await texBotAction(w.as(reader), reader, { op: "grant", bot: "ledger" }, d.door, d.deps)).isError, true);
  assert.deepEqual(d.calls, []);
});

test("a grant that is anybody else's, another workspace's or not bound as the bot is ended and never handed over", async () => {
  const w = await world();
  const session = sessionOf();
  const mine = [await sha256Hex(RUN_TOKEN)];
  for (const over of [
    { minted: runOf("ledger", { actorUserId: KIM }) },
    { minted: runOf("ledger", { workspaceId: "ws_other" }) },
    { bind: async () => ({ error: "refused" }) },
    { bind: async () => { throw new Error("gone"); } },
  ]) {
    const d = door({ store: w.as(session), ...over });
    const result = await texBotAction(w.as(session), session, { op: "grant", bot: "ledger" }, d.door, d.deps);
    assert.equal(result.isError, true);
    assert.ok(!JSON.stringify(result).includes(RUN_TOKEN));
    assert.deepEqual(d.calls.filter(([kind]) => kind === "end").map(([, workspace, body]) => [workspace, body.grants]), [[WS, mine]]);
  }
});

test("an end names its grants, and ends only the caller's own bot's", async () => {
  const w = await world();
  const session = runOf("ledger");
  const d = door({ store: w.as(session) });
  const end = (grants, over = {}) => texBotAction(w.as(session), session, { op: "end", bot: "ledger", ...(grants === undefined ? {} : { grants }), ...over }, d.door, d.deps);
  for (const bad of [undefined, [], null, "all", [HASH.toUpperCase()], [HASH.slice(1)], [RUN_TOKEN], Array(9).fill(HASH)]) assert.equal((await end(bad)).isError, true, String(bad));
  assert.deepEqual(d.calls, [], "an end that names none never reaches the control plane, where it would end them all");
  assert.deepEqual((await end([HASH])).structuredContent, { ended: "ended" });
  assert.deepEqual(d.calls, [["end", WS, { owner: "@nora", bot: "ledger", grants: [HASH] }]]);
  // Agent Mail stops saying it works (`texSigns.js`); a workspace that can't be told changes nothing of the end.
  const told = [];
  for (const texGiven of [async (fields) => void told.push(fields), async () => { throw new Error("away"); }]) assert.deepEqual((await texBotAction(w.as(session), session, { op: "end", bot: "ledger", grants: [HASH] }, d.door, { ...d.deps, openWorkspace: () => ({ texGiven }) })).structuredContent, { ended: "ended" });
  assert.deepEqual(told, [{ act: "over", bot: "ledger", runs: [HASH] }]);
  d.calls.splice(1);
  // Its person may too, after the card is gone and with every flag off; and only ever as themselves.
  await w.base.delete("bots/nora/ledger/about.md");
  const person = sessionOf({ flags: [] });
  await texBotAction(w.as(person), person, { op: "end", bot: "ledger", grants: [HASH] }, d.door, d.deps);
  await texBotAction(w.as(person), person, { op: "end", bot: "money", grants: [HASH] }, d.door, d.deps);
  assert.deepEqual(d.calls.slice(1).map(([, , body]) => [body.owner, body.bot]), [["@nora", "ledger"], ["@nora", "money"]]);
  const silent = door({ store: w.store, end: null });
  assert.deepEqual((await texBotAction(w.as(person), person, { op: "end", bot: "ledger", grants: [HASH] }, silent.door)).structuredContent, { ended: "unknown" });
});

test("another workspace is reached only by the person, through their own reach there", async () => {
  const w = await world();
  const there = await world({ notes: { "bots/nora/ledger/about.md": null, "bots/nora/desk/about.md": card({ name: "desk", holder: "Desk" }) } });
  const session = sessionOf();
  const target = sessionOf({ workspaceId: "ws_team", workspaceKind: "shared", workspaceSlug: "team" });
  const store = w.as(session);
  const named = [];
  store.openContext = async (name) => {
    named.push(name);
    if (name !== "@team") throw new Error("This connection has no access to that context.");
    return { session: target, store: there.as(target) };
  };
  const ask = (args, as = session) => texBotAction(store, as, args);
  assert.equal((await ask({ op: "settings", bot: "desk", context: "@team" })).structuredContent.name, "Desk");
  assert.equal((await ask({ op: "settings", bot: "desk" })).structuredContent.why, "no such bot");
  assert.deepEqual(await ask({ op: "settings", bot: "desk", context: "@secret" }), await ask({ op: "settings", bot: "nobody" }));
  assert.equal((await ask({ op: "settings", bot: "ledger", context: "@team" }, runOf("ledger"))).isError, true);
  assert.deepEqual(named, ["@team", "@secret"]);
});

test("a malformed ask is refused, and a test chat only reads settings", async () => {
  const w = await world();
  const session = sessionOf();
  for (const args of [null, [], "settings", {}, { op: "mint", bot: "ledger" }, { op: "settings", bot: "Not A Name" }, { op: "settings", bot: "ledger", owner: "@kim" }, { op: "grant" }, { op: "end", grants: [HASH] }, { op: "settings", context: "@team" }, { op: "toString", bot: "ledger" }]) {
    assert.equal((await texBotAction(w.as(session), session, args)).isError, true, JSON.stringify(args));
  }
  const refusal = (op) => texMcpTestChatActionRefusal({ name: "tex_bot", arguments: { op, bot: "ledger" } }, { testChat: true }, session);
  assert.equal(refusal("settings"), null);
  for (const op of ["grant", "end"]) assert.equal(refusal(op).isError, true);
  assert.equal(session.actorUserId, NORA);
});
