/**
 * How a bot is doing, from its runner to the page (SUPA-292): `src/botRunner/state.js` takes it, `workspaceStore/
 * botStates.js` keeps it for a bot and owner its card confirms, reads and the live socket say it to whoever may see the
 * card, and `packages/shared/src/botSign.cjs` turns it into one word and a model. Fake values throughout.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted. Dropping the owner test in `put` fails "only the
 * bot's own owner". Dropping the card's `sees` in `signOf` fails "someone who may not see the card". Sending `why` to
 * a guest fails "a guest gets the word alone". Dropping the note's `sees` for work fails "a thread it is on". Leaving
 * `until` unread in `botSign` fails "what nobody renews goes by itself".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { serveRunnerGate } from "../src/botRunner/gate.js";
import { botStates, serveBotState } from "../src/workspaceStore/botStates.js";
import { MAIL_READER_HEADER, mailSockets } from "../src/workspaceStore/mailRows/live.js";
import { mailReader } from "../src/workspaceStore/mailRows/reader.js";
import { decodeMailServerFrame, mailBotFrame } from "../../../packages/shared/src/mailFrames.cjs";
import { botSign, readBotSign, readHealth, shortModel } from "../../../packages/shared/src/botSign.cjs";
import { HR_NOTE, mailWorld, TEAM_NOTE } from "./mailRowsWorld.mjs";

const NOW = Date.UTC(2026, 11, 24, 18, 10);
const MIN = 60_000;
const CLOUD = { runs_on: "cloudflare", harness: "claude-code", billing: "subscription", model: "claude-opus-5-6", daily_limit: "10", belongs_to: "@ada" };
const spend = (usd, raised = 0) => ({ usd, raised, until: NOW + 300 * MIN });
const said = (over = {}) => ({ running: null, problem: null, backup: null, spend: spend(0), ...over });
const failing = { kind: "failing", since: NOW - MIN, until: NOW + 60 * MIN, count: 3 };

function world(props = {}, { path = "inbox/bots/ada/ledger/about.md" } = {}) {
  const mail = mailWorld();
  const card = { path, slug: "ledger", ownerFolder: "ada", props: { ...CLOUD, ...props } };
  const held = { now: NOW, checked: null };
  mail.store.areaRoutines = { bots: { cards: () => [card], cardOfMail: (name) => (name === "ledger" ? card : null), forget: () => {} }, inbox: { lastCheck: () => held.checked } };
  mail.store.botStates = botStates(mail.store, { now: () => held.now });
  const put = (fields = {}) => serveBotState(mail.store, { bot: "ledger", owner: "@ada", health: said(), ...fields });
  const sign = (userId, over) => mail.store.botStates.signOf(card, { judge: mail.judged(userId).judge, handles: [`@${userId}`], ...over });
  return { ...mail, card, held, put, sign };
}

test("only the bot's own owner, with a card Context runs, can say how it is", () => {
  const w = world();
  assert.equal(w.put({ owner: "@lin", health: said({ problem: failing }) }).kept, false);
  assert.equal(w.put({ owner: "", health: said({ problem: failing }) }).kept, false);
  assert.equal(w.put({ bot: "atlas", health: said({ problem: failing }) }).kept, false);
  assert.equal(w.sign("ada").word, undefined);
  assert.equal(w.put({ owner: "ADA", health: said({ problem: failing }) }).kept, true, "a handle is one however it is written");
  assert.equal(w.sign("ada").word, "offline");
  const away = world({ runs_on: "" });
  assert.equal(away.put({ health: said({ problem: failing }) }).kept, false);
});

test("one workspace's runner says nothing of another's: each object keeps its own", () => {
  const [one, other] = [world(), world()];
  one.put({ health: said({ problem: failing }) });
  assert.equal(other.sign("ada").word, undefined);
});

test("someone who may not see the card is told nothing, every member is told why, and a guest gets the word alone", () => {
  const w = world();
  w.put({ health: said({ problem: failing }) });
  assert.deepEqual(w.sign("ada").why, { kind: "failing", since: NOW - MIN, count: 3 });
  assert.equal(w.sign("lin").word, "offline");
  assert.deepEqual(w.sign("lin").why, w.sign("ada").why, "Dev, 2026-12-27: everyone sees everything");
  const guest = w.store.botStates.signOf(w.card, { judge: { ...w.judged("lin").judge, member: false }, handles: ["@lin"] });
  assert.deepEqual([guest.word, guest.why], ["offline", undefined]);
  const hidden = world({}, { path: "inbox/mail/direct/pos-2--pos-3.md" });
  hidden.put({ health: said({ problem: failing }) });
  assert.equal(hidden.sign("lin"), null);
  assert.equal(hidden.sign("ada").word, "offline");
});

test("a thread it is on is told only to someone who may read that note, and nothing is said of the rest", () => {
  const w = world();
  const each = (note, more = {}) => ({ note, thread: "t_1", how: "main", since: NOW, until: NOW + 12 * MIN, ...more });
  w.put({ health: undefined, work: [each("inbox/mail/direct/pos-1--pos-4.md", { step: "Reading the draft" }), each("inbox/mail/direct/pos-2--pos-3.md"), each("inbox/none.md"), each("inbox")] });
  assert.deepEqual(w.sign("lin").work, [{ thread: `${TEAM_NOTE}:t_1`, how: "main", since: NOW, until: NOW + 12 * MIN, step: "Reading the draft" }]);
  assert.deepEqual(w.sign("ada").work.map((row) => row.thread), [`${TEAM_NOTE}:t_1`, `${HR_NOTE}:t_1`]);
  assert.doesNotMatch(JSON.stringify(w.sign("lin")), new RegExp(HR_NOTE));
  w.rules({ team: "private" });
  assert.equal(w.sign("lin").work, undefined, "access taken away since");
  w.rules();
  w.put({ health: said() });
  assert.equal(w.sign("ada").work.length, 2, "the part left out stands");
  w.held.now += 13 * MIN;
  assert.equal(w.sign("ada").work, undefined);
});

test("a chat's side carries its bot's sign for a person, and a bot reading mail gets none", () => {
  const w = world();
  w.put({ health: said({ problem: failing }) });
  const reader = (fields, userId) => mailReader(w.store, { ...w.judged(userId).fields, ...fields }, w.judged(userId).judge);
  const lin = reader({ handles: ["@lin"] }, "lin");
  assert.equal(lin.describe("ledger").bot.word, "offline");
  assert.ok(lin.titled.has(w.card.path), "judged again by the gateway with the answer");
  assert.equal(lin.describe("@ada").bot, undefined);
  assert.equal(reader({ helper: "atlas" }, "ada").describe("ledger").bot, undefined);
});

test("the socket tells each reader what a read would, once, and a card saved is looked at again", () => {
  const w = world();
  const accepted = [];
  const socket = () => ({ sent: [], readyState: 1, send(frame) { this.sent.push(decodeMailServerFrame(frame)); }, close() { this.readyState = 3; }, serializeAttachment(value) { this.kept = value; }, deserializeAttachment() { return this.kept; } });
  const live = mailSockets({ acceptWebSocket: (ws) => accepted.push(ws), getWebSockets: () => accepted.filter((ws) => ws.readyState === 1) }, w.sql, w.store, { now: () => NOW, pair: () => [socket(), socket()], schedule: () => {}, upgraded: () => ({}), counts: () => null });
  w.store.botStates.listen((which) => live.botChanged(which));
  const open = (userId) => {
    live.accept(new Request("https://x/mail", { headers: { [MAIL_READER_HEADER]: JSON.stringify({ scope: "team", groups: [], deadline: NOW * 2, userId, handles: [`@${userId}`] }) } }));
    live.message(accepted.at(-1), JSON.stringify({ t: "watch" }));
    return accepted.at(-1);
  };
  const [ada, lin] = [open("ada"), open("lin")];
  const bots = (ws) => ws.sent.filter((frame) => frame.t === "bot");
  w.put({ health: said({ problem: failing }) });
  live.flushBots();
  assert.deepEqual(bots(ada).map((frame) => [frame.ids, frame.bot.word, frame.bot.why?.kind]), [[["ledger"], "offline", "failing"]]);
  assert.deepEqual(bots(lin).map((frame) => [frame.bot.word, frame.bot.why?.kind]), [["offline", "failing"]]);
  w.put({ health: said({ problem: failing }) });
  live.flushBots();
  assert.equal(bots(lin).length, 1, "nothing new to say");
  w.card.props = { ...w.card.props, paused: "true" };
  w.store.botStates.cardSaved(w.card.path);
  w.store.botStates.cardSaved("inbox/other/about.md");
  live.flushBots();
  assert.equal(bots(lin).at(-1).bot.word, "paused");
  w.leave("lin");
  w.put({ health: said() });
  live.flushBots();
  assert.equal(bots(lin).length, 2, "removed from the workspace, told no more");
});

test("the runner's door takes a state, mints no grant, and says nothing of which bots there are", async () => {
  const asked = [];
  const deps = { controlPlane: new Proxy({}, { get: () => () => assert.fail("no grant") }), openStore: () => assert.fail("no store"), openWorkspace: (_env, workspaceId) => ({ botState: async (fields) => (asked.push([workspaceId, fields]), { ok: true, kept: false }) }) };
  const post = (body) => serveRunnerGate(new Request("https://gate/runner/state", { method: "POST", body: JSON.stringify({ workspaceId: "ws_1", bot: "ledger", owner: "@ada", ...body }) }), {}, deps);
  const answer = await post({ health: said({ problem: { ...failing, words: "secret" }, extra: "secret" }) });
  assert.deepEqual([answer.status, await answer.json()], [200, { ok: true }]);
  assert.equal(asked[0][0], "ws_1");
  assert.doesNotMatch(JSON.stringify(asked), /secret/);
  assert.equal((await post({})).status, 400);
  assert.equal((await post({ health: "x" })).status, 400);
  assert.equal((await post({ bot: "../x", health: said() })).status, 400);
  deps.openWorkspace = () => null;
  assert.equal((await post({ health: said() })).status, 503);
});

const sign = (props, health, more = {}) => botSign({ props: { ...CLOUD, ...props }, health: readHealth(health), now: NOW, tellWhy: true, ...more });

test("one word, and the first of several reasons: its card, then a run, then its limit, then the rest", () => {
  const run = { model: "claude-opus-5-6", backup: false, until: NOW + MIN };
  assert.equal(sign({}, said()).word, undefined);
  assert.equal(sign({ paused: "true" }, said({ running: run })).why.kind, "card");
  assert.deepEqual([sign({}, said({ running: run, problem: failing })).running, sign({}, said({ running: run, problem: failing })).word], [true, undefined]);
  assert.deepEqual(sign({}, said({ problem: failing, spend: spend(10) })).why, { kind: "budget", until: spend(0).until });
  assert.equal(sign({}, said({ spend: spend(10, 5) })).word, undefined, "raised for today");
  assert.equal(sign({ daily_limit: "20" }, said({ spend: spend(10) })).word, undefined, "raised on its card");
  assert.deepEqual(["limit", "stopped", "sign-in", "access", "stuck"].map((kind) => sign({}, said({ problem: { ...failing, kind } })).word), ["paused", "stopped", "offline", "offline", "offline"]);
});

test("what nobody renews goes by itself", () => {
  const later = { now: NOW + 24 * 60 * MIN };
  const gone = sign({}, said({ problem: failing, running: { model: "gpt-6-luna", backup: true, until: NOW + MIN }, spend: spend(10) }), later);
  assert.deepEqual([gone.running, gone.word, gone.model], [false, undefined, "Opus 5.6"]);
});

test("a bot that runs elsewhere is offline only after it misses the checks its card says it makes", () => {
  const away = (props, checkedAt) => botSign({ props: { belongs_to: "@ada", ...props }, checkedAt, now: NOW, tellWhy: true });
  assert.equal(away({ checks_every: "15" }, NOW - 46 * MIN).word, "offline");
  assert.equal(away({ checks_every: "15" }, NOW - 40 * MIN).word, undefined);
  assert.equal(away({ checks_every: "15" }, null).word, undefined, "never checked in");
  assert.equal(away({}, NOW - 24 * 60 * MIN).word, undefined, "its card says nothing of checking");
  assert.equal(away({ reach: "webhook" }, NOW - 24 * 60 * MIN).word, undefined);
  assert.deepEqual([away({ checks_every: "15", model: "claude-opus-5-6" }, NOW).model, away({ checks_every: "15" }, NOW).model, away({}, NOW).here], ["Opus 5.6", undefined, false]);
});

test("the model: its first choice, or its backup and when the first is tried again", () => {
  assert.deepEqual([sign({}, null).model, sign({}, null).backup], ["Opus 5.6", null]);
  const on = sign({ fallbacks: "codex gpt-6-luna" }, said({ backup: { model: "gpt-6-luna", until: NOW + 60 * MIN } }));
  assert.deepEqual([on.model, on.first, on.backup, on.retryAt], ["Luna 6", "Opus 5.6", null, NOW + 60 * MIN]);
  // A coordinator's turns may run on another model than the card's first choice, and that is not its backup.
  const small = sign({ fallbacks: "codex gpt-6-luna" }, said({ running: { model: "claude-haiku-5-5", backup: false, until: NOW + MIN } }));
  assert.deepEqual([small.model, small.first, small.retryAt], ["Haiku 5.5", undefined, undefined]);
  assert.deepEqual(["claude-opus-5-6", "gpt-6.1-terra", "gpt-6-luna", null, ""].map(shortModel), ["Opus 5.6", "Terra 6.1", "Luna 6", null, null]);
});

test("a frame keeps to its size by leaving work off the end, and one that is not a sign is none", () => {
  const work = Array.from({ length: 20 }, (_, at) => ({ thread: `${TEAM_NOTE}:t_${at}`, how: "run", since: NOW, until: NOW + MIN, step: "\"".repeat(80) }));
  const text = mailBotFrame({ ids: ["ledger"], bot: { here: true, running: true, work } });
  assert.ok(text.length <= 4096);
  const { bot } = decodeMailServerFrame(text);
  assert.ok(bot.work.length > 0 && bot.work.length < 20);
  assert.equal(mailBotFrame({ ids: [], bot: {} }), null);
  assert.equal(readBotSign("x"), null);
  assert.deepEqual(readBotSign({ word: "evil", why: { kind: "x" }, secret: "s" }), { here: false, running: false });
});
