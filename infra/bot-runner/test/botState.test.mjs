/**
 * What the runner tells the workspace of its bot (`src/botState.js`, SUPA-292): only a change, a run renewed every five
 * minutes, a standing problem every six hours, and nothing in it but codes, counts, a model id and today's spend.
 * Driven through the runner's own Durable Object with a fake storage, container and gateway. Fake values throughout.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted. Sending on every report fails "a change is sent
 * once". Passing the renewal alarm to `nextAlarm` in `deliver` fails "mail never waits for the renewal". Leaving
 * `lastError` in the body fails "codes only".
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

const STUB = "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }";
const HOOKS = `export async function resolve(specifier, context, next) {
  if (specifier === "cloudflare:workers") return { url: "data:text/javascript," + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(HOOKS)}`);
const { BotRunner } = await import("../src/runner.js");
const { BATCH_MS, LIMITED_ERROR, LIMITED_RETRY_MS } = await import("../src/ledger.js");
const { backupOf, dayEnd, problemOf, sendState, PROBLEM_AGAIN_MS, PROBLEM_KEPT_MS, RUN_AGAIN_MS, RUN_KEPT_MS, UNSENT_AGAIN_MS } = await import("../src/botState.js");

const WHO = { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" };
const NOW = Date.UTC(2026, 11, 24, 18, 10);
const MAIL = { type: "mail", note: "inbox/mail/direct/a--b.md" };

function fake({ start = () => ({ skip: "no key" }), refuse = false } = {}) {
  const data = new Map([["who", WHO]]);
  const [waits, calls] = [[], []];
  let alarm = null;
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => {
      for (const [k, v] of typeof key === "object" ? Object.entries(key) : [[key, value]]) data.set(k, structuredClone(v));
    },
    delete: async (key) => data.delete(key),
    getAlarm: async () => alarm,
    setAlarm: async (at) => void (alarm = at),
  };
  const bot = {
    data,
    refuse,
    alarm: () => alarm,
    setAlarm: (at) => (alarm = at),
    states: () => calls.filter((each) => each.path === "/runner/state").map((each) => each.body),
    settle: async () => {
      while (waits.length > 0) await waits.shift();
    },
  };
  const container = { running: false, start: () => { throw new Error("no capacity"); }, setInactivityTimeout: async () => undefined, destroy: async () => undefined };
  bot.runner = new BotRunner(
    { storage, container, waitUntil: (work) => waits.push(work), blockConcurrencyWhile: (work) => work() },
    {
      GATEWAY: {
        fetch: async (request) => {
          const path = new URL(request.url).pathname;
          const body = await request.json();
          calls.push({ path, body });
          if (path === "/runner/state" && bot.refuse) return Response.json({ error: "unavailable" }, { status: 503 });
          return Response.json(path === "/runner/start" ? start(body) : { ok: true });
        },
      },
    },
  );
  return bot;
}
const running = (bot, run = {}) => {
  bot.data.set("state", "running");
  bot.data.set("run", { startedAt: NOW, harness: "claude-code", model: "claude-opus-5-6", ...run });
};

test("a run is said once, renewed every five minutes, and said again as it ends", async () => {
  const bot = fake();
  running(bot);
  await sendState(bot.runner, { now: NOW });
  await sendState(bot.runner, { now: NOW + 20_000 });
  assert.equal(bot.states().length, 1);
  assert.deepEqual(bot.states()[0].health.running, { model: "claude-opus-5-6", backup: false, until: NOW + RUN_KEPT_MS });
  await sendState(bot.runner, { now: NOW + RUN_AGAIN_MS });
  assert.equal(bot.states().length, 2);
  assert.equal(bot.states()[1].health.running.until, NOW + RUN_AGAIN_MS + RUN_KEPT_MS);
  bot.data.set("state", "idle");
  bot.data.delete("run");
  await sendState(bot.runner, { now: NOW + RUN_AGAIN_MS + 1 });
  assert.equal(bot.states()[2].health.running, null);
  await sendState(bot.runner, { now: NOW + 5 * PROBLEM_AGAIN_MS });
  assert.equal(bot.states().length, 3);
  assert.equal(bot.alarm(), null, "a bot with nothing wrong sets no alarm of its own");
});

test("a coordinator's header is the model its turns run on, for the rest of that run, and its backup is still the run's", async () => {
  const bot = fake();
  const HAIKU = "claude-haiku-5-5";
  running(bot, { coordinator: true });
  await sendState(bot.runner, { now: NOW });
  await sendState(bot.runner, { now: NOW + 1, model: HAIKU });
  await sendState(bot.runner, { now: NOW + 2 });
  assert.deepEqual(bot.states().map(({ health }) => [health.running.model, health.running.backup]), [["claude-opus-5-6", false], [HAIKU, false]], "an object that woke mid-run does not go back to the card's");
  assert.equal(bot.data.get("stateSent").lastRun.model, "claude-opus-5-6");
  running(bot, { coordinator: true, startedAt: NOW + 5 });
  await sendState(bot.runner, { now: NOW + 5 });
  assert.equal(bot.states().at(-1).health.running.model, "claude-opus-5-6", "another run's word is not this one's");
  running(bot);
  await sendState(bot.runner, { now: NOW + 6, model: HAIKU });
  assert.equal(bot.states().at(-1).health.running.model, "claude-opus-5-6", "only a coordinator's turns have a model of their own");
});

test("codes only: no error text, name, sign-in or line of mail is in what is sent", async () => {
  const bot = fake();
  bot.data.set("lastError", "secret words from a crash");
  bot.data.set("failStreak", 3);
  bot.data.set("queue", [{ ...MAIL, topic: "private topic" }]);
  bot.data.set("queuedAt", NOW);
  bot.data.set("state", "waiting");
  await sendState(bot.runner, { now: NOW });
  const [body] = bot.states();
  assert.deepEqual(Object.keys(body).sort(), ["bot", "health", "owner", "workspaceId"]);
  assert.deepEqual(body.health.problem, { kind: "failing", since: NOW, until: NOW + PROBLEM_KEPT_MS, count: 3 });
  assert.doesNotMatch(JSON.stringify(body), /secret|private|inbox/);
});

test("a send nobody took is tried again, and a standing problem renews itself from an idle bot", async () => {
  const bot = fake({ refuse: true });
  bot.data.set("lastSkip", "no key");
  await sendState(bot.runner, { now: NOW });
  assert.equal(bot.alarm(), NOW + UNSENT_AGAIN_MS);
  bot.refuse = false;
  bot.setAlarm(null);
  await sendState(bot.runner, { now: NOW + UNSENT_AGAIN_MS });
  assert.equal(bot.states().length, 2);
  assert.equal(bot.states()[1].health.problem.kind, "sign-in");
  assert.equal(bot.alarm(), NOW + UNSENT_AGAIN_MS + PROBLEM_AGAIN_MS);
  await sendState(bot.runner, { now: NOW + UNSENT_AGAIN_MS + PROBLEM_AGAIN_MS });
  assert.equal(bot.states().length, 3);
  assert.equal(bot.states()[2].health.problem.since, bot.states()[1].health.problem.since, "since stays when it began");
});

test("mail never waits for the renewal alarm of an idle bot", async () => {
  const bot = fake();
  bot.setAlarm(Date.now() + PROBLEM_AGAIN_MS);
  await bot.runner.deliver({ ...WHO, item: MAIL, urgent: false });
  await bot.settle();
  assert.ok(bot.alarm() <= Date.now() + BATCH_MS);
  assert.equal(bot.data.get("state"), "waiting");
});

test("an idle bot's own alarm starts nothing", async () => {
  const bot = fake({ start: () => assert.fail("no run") });
  bot.data.set("lastSkip", "no key");
  await bot.runner.alarm();
  await bot.settle();
  assert.equal(bot.data.get("state"), "idle");
  assert.equal(bot.states().at(-1).health.problem.kind, "sign-in");
});

test("a new sign-in clears the old refusal at once", async () => {
  const bot = fake();
  bot.data.set("lastSkip", "no key");
  await sendState(bot.runner, { now: NOW });
  await bot.runner.signedIn();
  await bot.settle();
  assert.equal(bot.states().at(-1).health.problem, null);
});

test("a used-up plan is a pause until the next try, and none where the next run has another sign-in", () => {
  const base = { state: "waiting", queue: [MAIL], queuedAt: NOW, health: { ok: true }, failStreak: 0, lastError: LIMITED_ERROR, lastRunAt: NOW, now: NOW };
  const alarm = NOW + LIMITED_RETRY_MS;
  assert.deepEqual([problemOf({ ...base, alarm }).kind, problemOf({ ...base, alarm }).next], ["limit", alarm]);
  assert.equal(problemOf({ ...base, alarm, handedOff: true }), null);
  assert.equal(problemOf({ ...base, state: "idle", queue: [], alarm: null, now: NOW + LIMITED_RETRY_MS + 1 }), null);
});

test("a failed run with work left is stopped until it is tried again; one with none left is not", () => {
  const base = { queuedAt: NOW, health: { ok: true }, retrying: true, failStreak: 1, lastError: "x", lastRunAt: NOW, alarm: NOW + 60_000, now: NOW };
  assert.deepEqual(problemOf({ ...base, state: "waiting", queue: [MAIL] }), { kind: "stopped", since: NOW, until: NOW + PROBLEM_KEPT_MS, next: NOW + 60_000 });
  assert.equal(problemOf({ ...base, state: "idle", queue: [] }), null);
  assert.equal(problemOf({ ...base, state: "waiting", queue: [MAIL], retrying: false }), null, "new mail for it only waits its turn");
});

test("the backup is said while the first choice rests, and ends when that is tried again", () => {
  assert.equal(backupOf({ fallbackUntil: 0, lastRun: null, now: NOW }), null);
  assert.deepEqual(backupOf({ fallbackUntil: NOW + 5, lastRun: { model: "gpt-6-luna", backup: true }, now: NOW }), { model: "gpt-6-luna", until: NOW + 5 });
  assert.deepEqual(backupOf({ fallbackUntil: NOW + 5, lastRun: { model: "claude-opus-5-6", backup: false }, now: NOW }), { model: null, until: NOW + 5 });
  assert.equal(backupOf({ fallbackUntil: NOW, lastRun: { model: "gpt-6-luna", backup: true }, now: NOW }), null);
});

test("what it is on is sent when it changes, by thread and not by the clock", async () => {
  const bot = fake();
  running(bot);
  const on = (at, more = {}) => [{ note: MAIL.note, thread: "t_1", how: "main", since: NOW, until: at + RUN_KEPT_MS, ...more }];
  await sendState(bot.runner, { now: NOW, work: on(NOW) });
  await sendState(bot.runner, { now: NOW + 20_000, work: on(NOW + 20_000) });
  assert.equal(bot.states().length, 1);
  await sendState(bot.runner, { now: NOW + 40_000, work: on(NOW + 40_000, { step: "Reading the draft" }) });
  assert.deepEqual(Object.keys(bot.states()[1]).sort(), ["bot", "owner", "work", "workspaceId"]);
  await sendState(bot.runner, { now: NOW + 60_000 });
  assert.equal(bot.states().length, 2, "a caller that does not know says nothing of it");
  await sendState(bot.runner, { now: NOW + 80_000, work: [] });
  assert.deepEqual(bot.states()[2].work, []);
});

test("a day of spend ends at midnight ET, the nights the clocks change too", () => {
  assert.equal(new Date(dayEnd(NOW)).toISOString(), "2026-12-25T05:00:00.000Z");
  assert.equal(new Date(dayEnd(Date.UTC(2026, 10, 1, 12))).toISOString(), "2026-11-02T05:00:00.000Z");
  assert.equal(new Date(dayEnd(Date.UTC(2026, 2, 8, 12))).toISOString(), "2026-03-09T04:00:00.000Z");
});
