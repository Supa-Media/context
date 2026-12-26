// One kind of bot's shared shapes (SUPA-367, docs/decisions/app-and-console/one-kind-of-bot.md): what a card's lines
// choose, who owns a turn, a bot's own store, and that none of it changes what runs today.
import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import botRunner from "../../../packages/shared/src/botRunner.cjs";
import engineChoice from "../../../packages/shared/src/texContract/engineChoice.cjs";
import flags from "../../../packages/shared/src/texShared/flags.cjs";
import texKeys from "../../../packages/shared/src/texContract/texKeys.cjs";
import turnOwner from "../../../packages/shared/src/texContract/turnOwner.cjs";
import wire from "../../../packages/shared/src/texContract/texStoreWire.cjs";
import workList from "../../../packages/shared/src/texContract/workList.cjs";
import { threadBoard } from "../../../infra/bot-runner/src/threads.mjs";
import { applySteps, MAX_STEPS, MAX_STEP_TEXT } from "../../../infra/bot-runner/src/threadSteps.mjs";
import { noteProperties } from "../src/lists/properties.js";
import { isPlumbing } from "../src/privacy/engine.js";
import { TexStoreUnavailable, withTexRouting } from "../src/store/texRouting.js";
import { handleTexStoreDoor } from "../src/texStore/door.js";

const { DEFAULT_ENGINE_CHOICE, engineLinesOf, isEngineChoice } = engineChoice;
const card = (...lines) => noteProperties(["---", ...lines, "---", "# Worker"].join("\n"));
const read = (...lines) => engineLinesOf(card(...lines), "bot");

test("what only bots see is on for everyone, and what a person texting Tex could notice is on for staff", () => {
  const everyone = ["bots.grant-per-run", "bots.on-tex", "bots.one-home"];
  for (const id of everyone.filter(flags.isFlagId)) assert.equal(flags.FLAGS[id].defaultOn, true, id);
  const staff = ["bots.engine-choice", "bots.helpers-box", "bots.own-computers", "bots.turns-on-computers", "bots.work-list", "tex.no-group-lending"];
  // A flag launched or removed since is no longer listed, and that is fine; take its id out here too.
  for (const id of staff.filter(flags.isFlagId)) {
    assert.equal(flags.FLAGS[id].staff, true, id);
    assert.equal(flags.FLAGS[id].defaultOn, undefined, id);
    assert.equal(flags.FLAGS[id].longLived, undefined, id);
  }
});

test("a bot on our own models has its helpers on a computer only when its card names one", () => {
  const helpers = (...lines) => read("system: tex", ...lines).helperComputer;
  assert.deepEqual([helpers("harness: pi", "computer: any"), helpers("harness: pi", "computer: Mac_1")], ["any", "Mac_1"]);
  // No line, a line that can't be read, and any other card: none, never "any".
  for (const lines of [["harness: pi"], ["harness: pi", "computer:"], ["harness: pi", "computer: my mac!"], ["computer: any"], ["harness: codex", "runs_on: computer", "computer: any"], ["harness: pi", "runs_on: computer", "computer: any"], ["harness: pi", "computer: any", "only_my_computers: on"]]) {
    assert.equal(helpers(...lines), null, lines.join(", "));
  }
  // The bot itself still runs on our models, on Tex.
  assert.deepEqual(read("harness: pi", "computer: any").choice, { ...DEFAULT_ENGINE_CHOICE, source: "bot" });
  assert.equal(engineLinesOf({ harness: "pi", computer: "any" }, "person").helperComputer, null);
});

test("a card's lines choose an engine, a place and a computer", () => {
  const chosen = (engine, place, computer = null, onlyMine = false) => ({ engine, place, computer, onlyMine, source: "bot" });
  assert.deepEqual(read("system: tex", "harness: claude-code", "runs_on: cloudflare"), { system: "tex", onlyMine: false, choice: chosen("claude-code", "box"), problems: [], helperComputer: null });
  assert.deepEqual(read("harness: codex", "runs_on: computer").choice, chosen("codex", "computer", "any"));
  assert.deepEqual(read("harness: antigravity", "runs_on: computer", "computer: Mac_1", "only_my_computers: on").choice, chosen("antigravity", "computer", "Mac_1", true));
  assert.deepEqual(read("harness: pi").choice, chosen("pi", "worker"));
  assert.deepEqual(engineLinesOf({ harness: "pi" }, "person").choice, { ...DEFAULT_ENGINE_CHOICE, source: "person" });
  assert.equal(isEngineChoice(DEFAULT_ENGINE_CHOICE), true);
});

test("missing or bad lines choose nothing, which is today's path", () => {
  for (const props of [null, undefined, "x", {}, card("harness: codex"), card("harness: codex", "runs_on: self-hosted")]) {
    assert.deepEqual(engineLinesOf(props, "bot"), { system: "runner", onlyMine: false, choice: null, problems: [], helperComputer: null });
  }
  const bad = (problems, ...lines) => {
    const { choice, problems: found } = read(...lines);
    assert.deepEqual([choice, found], [null, problems], lines.join(", "));
  };
  bad(["harness"], "harness: opencode", "runs_on: cloudflare");
  bad(["harness"], "harness: [codex, pi]", "runs_on: cloudflare");
  bad(["runs_on"], "harness: codex", "runs_on: laptop");
  bad(["runs_on"], "harness: pi", "runs_on: computer");
  // A typo names no computer; it is never read as any computer.
  bad(["computer"], "harness: codex", "runs_on: computer", "computer: my mac!");
  bad(["only_my_computers"], "harness: codex", "runs_on: cloudflare", "only_my_computers: on");
  bad(["only_my_computers"], "harness: pi", "only_my_computers: on");
  assert.equal(engineLinesOf({ harness: "pi" }, "somebody").choice, null);
  for (const said of ["system: Tex2", "system: texx", "system: [tex]", "system:"]) assert.equal(read(said).system, "runner", said);
});

test("only my computers is still known when the other lines can't be read", () => {
  assert.deepEqual([read("harness: codx", "runs_on: computer", "only_my_computers: on")].map((r) => [r.onlyMine, r.choice]), [[true, null]]);
  assert.deepEqual([read("harness: codex", "runs_on: computer", "only_my_computers: maybe")].map((r) => [r.onlyMine, r.choice]), [[true, null]]);
  for (const off of ["only_my_computers: off", "only_my_computers:", "other: x"]) assert.equal(read(off).onlyMine, false, off);
});

test("a choice that could send our key or a cloud backup where it may not go is no choice", () => {
  const good = { engine: "codex", place: "computer", computer: "any", onlyMine: true, source: "person" };
  assert.equal(isEngineChoice(good), true);
  for (const change of [{ engine: "pi" }, { engine: "gpt" }, { place: "worker" }, { place: "box" }, { place: "box", computer: null }, { computer: null }, { computer: "../x" }, { onlyMine: "on" }, { source: "group" }]) {
    assert.equal(isEngineChoice({ ...good, ...change }), false, JSON.stringify(change));
  }
});

test("the new lines change nothing a card does today", () => {
  const NEW = { system: "tex", computer: "Mac_1", only_my_computers: "on" };
  const cards = [
    {},
    { runs_on: "cloudflare" },
    { runs_on: "cloudflare", harness: "codex", model: "gpt-5.4", billing: "subscription", fallbacks: "[claude]" },
    { runs_on: "self-hosted", harness: "hermes" },
    { runs_on: "computer", harness: "claude-code" },
    { runs_on: "cloudflare", harness: "pi" },
  ];
  for (const props of cards) {
    // `computer` is read today too (context#1766): it names the computer, and changes nothing else.
    const { system, onlyMyComputers, computer, ...today } = botRunner.runSettings(props);
    assert.deepEqual([system, onlyMyComputers, computer], ["runner", false, "any"]);
    const { system: moved, onlyMyComputers: mine, computer: named, ...after } = botRunner.runSettings({ ...props, ...NEW });
    assert.deepEqual([moved, mine, named], ["tex", true, "Mac_1"]);
    assert.deepEqual(after, today);
    assert.equal(botRunner.runsOnCloudflare({ ...props, ...NEW }), botRunner.runsOnCloudflare(props));
    assert.deepEqual(botRunner.fallbacksOf({ ...props, ...NEW }).map((each) => [each.harness, each.model]), botRunner.fallbacksOf(props).map((each) => [each.harness, each.model]));
  }
  // A computer is never our cloud (context#1766 gives it a path of its own), and pi never starts Claude in its place.
  assert.equal(botRunner.runSettings({ runs_on: "computer" }).runsOn, "computer");
  assert.equal(botRunner.runsOnCloudflare({ runs_on: "computer", harness: "claude-code" }), false);
  assert.equal(botRunner.runsOnCloudflare({ runs_on: "cloudflare", harness: "pi" }), false);
});

test("only the lease holder may act, and a record that can't be read holds nothing", () => {
  const { didKey, holdsLease, turnOwnerOf } = turnOwner;
  const turn = "evt:1";
  const did = [{ key: didKey(turn, 1), kind: "tool", name: "write", repeatable: true }, { key: didKey(turn, 2), kind: "send", name: "email", repeatable: false }];
  const record = { turn, attempt: 2, step: "box", leaseUntil: 100, did };
  assert.deepEqual(turnOwnerOf(JSON.parse(JSON.stringify({ ...record, extra: 1 }))), record);
  assert.equal(holdsLease(record, turn, 2, 99), true);
  assert.equal(holdsLease(record, turn, 1, 99), false, "the run it was taken from");
  assert.equal(holdsLease(record, turn, 2, 100), false, "run out");
  assert.equal(holdsLease(record, "evt:2", 2, 99), false, "another turn");
  const first = did[0];
  const broken = [null, [], { ...record, attempt: 0 }, { ...record, step: "laptop" }, { ...record, leaseUntil: "100" }, { ...record, did: undefined }];
  for (const one of [{ ...first, key: "evt:2:1" }, { ...first, key: "evt:1:0" }, { ...first, kind: "read" }, { ...first, repeatable: undefined }]) broken.push({ ...record, did: [one] });
  broken.push({ ...record, did: [first, first] });
  for (const each of broken) {
    assert.equal(turnOwnerOf(each), null, JSON.stringify(each));
    assert.equal(holdsLease(each, turn, 2, 99), false);
  }
  assert.throws(() => didKey(turn, 0));
  assert.throws(() => didKey("", 1));
});

const NOTE = "0199a000-0000-7000-8000-00000000000a";
const BOT_KEY = `tex/bot:w1:b1/notes/${NOTE}.md`;

test("a bot's store is an object of its own, never a person's, a chat's or a workspace's", async () => {
  assert.equal(wire.ownerName({ bot: "w1:b1" }), "bot:w1:b1");
  assert.deepEqual(wire.botOf("bot:w1:b1"), { workspaceId: "w1", botId: "b1" });
  for (const other of ["person:w1", "chat:w1", "bot:w1", "bot:w1:b1:c1", "bot::b1", "xbot:w1:b1", null]) assert.equal(wire.botOf(other), null, String(other));
  // Two parts or nothing: a loose id could name another bot's store.
  for (const bot of ["", "w1", "w1:", ":b1", "w1:b1:c1", "w1:b/1", 7]) assert.throws(() => wire.ownerName({ bot }), String(bot));
  assert.throws(() => wire.ownerName({ bot: "w1:b1", person: "w1" }));
  assert.throws(() => wire.ownerName({ bot: "w1:b1", chat: "c1" }));
  assert.throws(() => wire.placedName("person:w1:b1"));
  assert.throws(() => wire.mergedName("bot:w1:b1"));
  assert.equal(wire.personWorkspaceOf("bot:w1:b1"), null);

  const seen = [];
  const namespace = (label) => ({ idFromName: (name) => name, get: (id) => ({ fetch: async (request) => (seen.push([label, id, request.headers.get("x-tex-owner")]), new Response(null)) }) });
  const byName = (ns, name) => ns.get(ns.idFromName(name));
  const others = { TEX_STORE: namespace("tex"), WORKSPACE_STORE: namespace("workspace") };
  assert.equal(wire.texStoreStubWith(byName, others, { bot: "w1:b1" }), null, "with no store of its own a bot has none, and is not put in another");
  await wire.texStoreStubWith(byName, { ...others, BOT_STORE: namespace("bot") }, { bot: "w1:b1" }).fetch(new Request("https://tex-store.internal/get"));
  assert.deepEqual(seen, [["bot", "enam:bot:w1:b1", "bot:w1:b1"]]);
});

test("a bot's key is hidden plumbing, and no store opens it, its own workspace's included", async () => {
  assert.deepEqual(texKeys.splitTexKey(BOT_KEY), { owner: "bot:w1:b1", key: `notes/${NOTE}.md` });
  assert.equal(texKeys.texKeyFor("bot:w1:b1", `notes/${NOTE}.md`), BOT_KEY);
  assert.equal(isPlumbing(BOT_KEY), true);
  assert.equal(texKeys.goesToObject(BOT_KEY), true);
  assert.equal(texKeys.goesToObject("tex/bot:w1:b1/notes/", { prefix: true }), true);
  for (const key of [`tex/bot:w1/notes/${NOTE}.md`, `tex/bot:w1:b1:c/notes/${NOTE}.md`, `tex/person:w1:b1/notes/${NOTE}.md`]) assert.equal(texKeys.isTexKey(key), false, key);

  const reached = [];
  const bucket = Object.fromEntries(["get", "head", "put", "delete", "list"].map((name) => [name, async () => (reached.push(name), null)]));
  const opened = [];
  const over = (options) => withTexRouting(bucket, { homeChat: async () => true, texStore: (owner) => (opened.push(owner), { ...bucket, ledger: owner }), ...options });
  // Its own workspace's, another workspace's store, a workspace whose id only begins the same, one with no id, and a group chat's own turn.
  for (const options of [{ workspaceId: "w1" }, { workspaceId: "w2" }, { workspaceId: "w" }, { workspaceId: "w1:b1" }, { workspaceId: "" }, {}, { workspaceId: "w1", chats: ["c1"] }]) {
    const store = over(options);
    for (const name of ["get", "head", "put", "delete"]) await assert.rejects(store[name](BOT_KEY, "x"), TexStoreUnavailable, `${JSON.stringify(options)} ${name}`);
    await assert.rejects(store.list({ prefix: "tex/bot:w1:b1/" }), TexStoreUnavailable, `${JSON.stringify(options)} list`);
    if (options.workspaceId !== "w1" || options.chats) assert.notEqual(store.botLedger("b1"), "bot:w1:b1", `${JSON.stringify(options)} ledger`);
  }
  for (const id of ["", "b1:c1", "../b1", "w1:b1", undefined]) assert.equal(over({ workspaceId: "w1" }).botLedger(id === undefined ? "b/1" : id), null, String(id));
  assert.deepEqual([reached, opened.filter((owner) => owner.startsWith("bot:w1:"))], [[], []]);

  // The one way in: its ledger, from its own workspace's store.
  assert.equal(over({ workspaceId: "w1" }).botLedger("b1"), "bot:w1:b1");
  assert.deepEqual([reached, opened.at(-1)], [[], "bot:w1:b1"]);
});

test("the store's outside door refuses a bot's owner, whatever the ticket says", async () => {
  const headers = { authorization: "Bearer s3cret-for-this-test", "x-tex-ticket": "t", "x-tex-owner": "bot:w1:b1", "x-tex-call": "get" };
  let asked = 0;
  const controlPlane = { openTexStoreTicket: async () => (asked++, { workspaceId: "w1", owners: ["bot:w1:b1"] }) };
  const ask = (owner) => handleTexStoreDoor(new Request("https://gateway.test/internal/tex-store", { method: "POST", headers: { ...headers, "x-tex-owner": owner } }), { GATEWAY_SECRET: "s3cret-for-this-test" }, { controlPlane });
  assert.equal((await ask("bot:w1:b1")).status, 400);
  assert.equal(asked, 0);
  // The same call for a person gets as far as the ticket, so the refusal above is the owner's.
  assert.equal((await ask("person:w1")).status, 403);
  assert.equal(asked, 1);
});

test("the work list keeps the ids, states and limits of the runner's threads", () => {
  assert.deepEqual([workList.MAX_STEPS, workList.MAX_STEP_TEXT], [MAX_STEPS, MAX_STEP_TEXT]);
  const { steps } = applySteps({ steps: [], state: "working" }, ["set", "Read the brief", "Write the fix"]);
  const row = { id: "t-3", name: "Card lookup", task: "projects/card/about.md", state: "review", model: "claude-opus-5-6", startedAt: 5, lastProgressAt: 9, endedAt: 9, pr: "ada/repo#12", steps };
  assert.deepEqual(workList.threadOf(row), { ...row, engine: "", place: "", computer: null, session: "", reason: null });
  const waiting = workList.threadOf({ ...row, state: "waiting", say: ` Which\none?${"x".repeat(1500)}`, options: ["Yes", "Yes", "", 4, "c".repeat(81), "d".repeat(80), "e", "f", "g"] });
  assert.deepEqual([waiting.say.length, waiting.say.slice(0, 10), waiting.options], [workList.MAX_SAY, "Which one?", ["Yes", "d".repeat(workList.MAX_OPTION), "e", "f"]]);
  const empty = workList.threadOf({ ...row, say: " ", options: ["Yes"] });
  assert.deepEqual(["say" in empty, "options" in empty], [false, false], "nothing said, and answers only while it waits");
  const list = workList.workListOf({ threads: [row, { ...row, state: "done" }, { ...row, id: "3" }, { ...row, id: "t-4", state: "lost" }, null, { id: "t-5", state: "working", steps: Array(20).fill({ text: "a\nb", state: "todo" }) }] });
  assert.deepEqual(list.threads.map((each) => [each.id, each.state, each.steps.length]), [["t-3", "review", 2], ["t-5", "working", MAX_STEPS]]);
  assert.equal(list.threads[1].steps[0].text, "a b");
  assert.deepEqual(workList.workListOf(null), { threads: [] });
});

test("every state the runner writes in threads.json is one the work list reads, and there is no other", () => {
  const dir = mkdtempSync(join(tmpdir(), "threads-"));
  try {
    const board = threadBoard(dir, () => 5);
    const start = (group) => board.add({ group, model: "claude-opus-5-6", tasks: [{ name: `Thread ${group}`, note: "projects/card/about.md" }] });
    start(1);
    start(2).report({ steps: [], state: "waiting" });
    const third = start(3);
    third.opened("ada/repo#12");
    third.finish({ status: "done" });
    start(4).finish({ status: "done" });
    start(5).finish({ status: "failed", reason: "error" });
    board.flush();
    const written = JSON.parse(readFileSync(join(dir, "threads.json"), "utf8"));
    const read = workList.workListOf(written).threads;
    assert.deepEqual(read.map((each) => each.state), workList.THREAD_STATES);
    // Nothing the runner wrote is lost on the way.
    for (const [i, row] of written.threads.entries()) for (const [key, value] of Object.entries(row)) assert.deepEqual(read[i][key], value, `${row.id} ${key}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
