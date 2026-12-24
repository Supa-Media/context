/**
 * What the runner says it is on, driven through its own Durable Object (SUPA-290): from the poll that finds a claim, to
 * the end of a run that finished, failed or lost its box. `workSignal.test.mjs` has the rules; this has the wiring.
 * Fake storage, container and gateway, and fake values throughout.
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted:
 *  1. `#box = null` answered as an empty box in `workNow` → "an object that woke mid-run leaves what was said standing".
 *  2. `stoppedWork` told every run failed → "a run that ended as it should leaves nothing behind".
 *  3. The report after the reply slot dropped from `#forward` → "a message the reply slot takes is said at once".
 *  4. `next - now < POLL_MS` dropped → "a run the next one takes up at once has not stopped".
 *  5. The coordinator left out of the report in `#forward` → "a message a coordinator takes is said at once".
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

const WHO = { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" };
const ASK = { type: "mail", unified: "1", note: "projects/roof/mail.md", thread: "t_roof", version: "1", human: "1" };
const CLAIM = { note: ASK.note, thread: ASK.thread, group: "a1" };
const poll = (work, exit = "executing") => `${exit}\nwork ${JSON.stringify(work)}\n`;

/** A bot mid-run; `says` is what its box answers a poll, and any other command answers `other`. */
function fake({ run = {}, says = () => "executing", other = "", human = false } = {}) {
  const data = new Map(Object.entries({ who: WHO, state: "running", run: { startedAt: Date.now(), secretsAt: Date.now(), model: "claude-opus-5-6", harness: "claude-code", unified: true, asks: [ASK], ...run } }));
  const [waits, sent] = [[], []];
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
  const container = {
    running: true,
    setInactivityTimeout: async () => undefined,
    exec: async (command) => {
      const text = command.join(" ").includes("/exit 2>/dev/null") ? says() : other;
      return { exitCode: Promise.resolve(0), output: async () => ({ stdout: new TextEncoder().encode(text), exitCode: 0 }) };
    },
    destroy: async function () {
      this.running = false;
    },
  };
  const env = {
    ...(human ? { HUMAN_REPLY_SLOT: "1" } : {}),
    GATEWAY: {
      fetch: async (request) => {
        const body = await request.json();
        if (new URL(request.url).pathname === "/runner/state" && body.work) sent.push(body.work);
        bot.heard?.(body);
        return Response.json({ ok: true });
      },
    },
  };
  const make = () => new BotRunner({ storage, container, waitUntil: (work) => waits.push(work), blockConcurrencyWhile: (work) => work() }, env);
  const bot = { data, container, sent, runner: make(), wakeAgain: () => (bot.runner = make()) };
  bot.settle = async () => {
    while (waits.length > 0) await waits.shift();
  };
  bot.alarm = async () => {
    await bot.runner.alarm();
    await bot.settle();
  };
  return bot;
}
const said = (work) => work.map(({ since: _, until: __, ...rest }) => rest);

test("a claim is said with its step, a new step is said, and the same one is not said again", async () => {
  let step = "Reading the roof quotes";
  const bot = fake({ says: () => poll({ claims: [CLAIM], quick: [], steps: { a1: step } }) });
  await bot.alarm();
  await bot.alarm();
  assert.deepEqual(bot.sent.map(said), [[{ note: ASK.note, thread: ASK.thread, how: "main", step }]]);
  step = "Writing up the two best";
  await bot.alarm();
  assert.equal(bot.sent.length, 2);
  assert.equal(bot.sent[1][0].step, step);
});

test("an object that woke mid-run leaves what was said standing until it hears from the box", async () => {
  const bot = fake({ says: () => poll({ claims: [CLAIM], quick: [], steps: {} }) });
  await bot.alarm();
  bot.wakeAgain();
  await bot.runner.report();
  assert.equal(bot.sent.length, 1);
});

test("a box that died leaves the person's thread stopped, and the run that takes it up says so", async () => {
  const bot = fake({ says: () => poll({ claims: [CLAIM], quick: [], steps: {} }) });
  await bot.alarm();
  bot.container.running = false;
  await bot.alarm();
  assert.deepEqual(said(bot.sent.at(-1)), [{ note: ASK.note, thread: ASK.thread, how: "stopped" }]);
  bot.data.set("state", "running");
  bot.data.set("run", { startedAt: Date.now(), secretsAt: Date.now(), harness: "claude-code", model: "claude-opus-5-6", unified: true, asks: [] });
  bot.container.running = true;
  await bot.alarm();
  assert.deepEqual(said(bot.sent.at(-1)), [{ note: ASK.note, thread: ASK.thread, how: "main" }]);
});

test("a run the next one takes up at once has not stopped", async () => {
  const bot = fake({ run: { backup: true }, says: () => poll({ claims: [CLAIM], quick: [], steps: {} }) });
  await bot.alarm();
  bot.container.running = false;
  bot.data.set("queuedAt", Date.now() - 3_600_000);
  bot.data.set("continuations", 0);
  bot.data.set("run", { ...bot.data.get("run"), asks: [{ ...ASK, urgency: "urgent" }] });
  await bot.alarm();
  assert.deepEqual(bot.sent.at(-1), []);
});

test("a run that ended as it should leaves nothing behind, an older stop included", async () => {
  let answer = poll({ claims: [CLAIM], quick: [], steps: {} });
  const bot = fake({ says: () => answer });
  bot.data.set("stoppedWork", [{ note: "projects/roof/mail.md", thread: "t_older", since: Date.now(), until: Date.now() + 3_600_000 }]);
  await bot.alarm();
  assert.equal(bot.sent[0].length, 2);
  // It still held the thread: it chose to say nothing there.
  answer = poll({ claims: [CLAIM], quick: [], steps: {} }, "0");
  await bot.alarm();
  assert.deepEqual(bot.sent.at(-1), []);
  assert.deepEqual(bot.data.get("stoppedWork"), []);
});

test("a message the reply slot takes is said at once, not at the next poll", async () => {
  const bot = fake({ run: { asks: [] }, human: true, says: () => poll({ claims: [], quick: [], steps: {} }) });
  await bot.alarm();
  const answer = await bot.runner.deliver({ ...WHO, item: ASK, urgent: true });
  assert.equal(answer.live, true);
  await bot.settle();
  assert.deepEqual(said(bot.sent.at(-1)), [{ note: ASK.note, thread: ASK.thread, how: "quick" }]);
});

test("a message a coordinator takes is said at once, with no claim and no reply slot", async () => {
  const bot = fake({ run: { asks: [], coordinator: true }, human: true, says: () => poll({ claims: [], quick: [], steps: {} }) });
  await bot.alarm();
  assert.deepEqual(bot.sent, []);
  const answer = await bot.runner.deliver({ ...WHO, item: ASK, urgent: true });
  assert.equal(answer.live, true);
  await bot.settle();
  assert.deepEqual(bot.sent.map(said), [[{ note: ASK.note, thread: ASK.thread, how: "run" }]]);
});

test("a coordinator's turn is said from its box: what it is doing, and the model it runs on", async () => {
  const health = [];
  const bot = fake({ run: { coordinator: true }, says: () => poll({ claims: [], quick: [], steps: {}, doing: "mcp__context__search", model: "claude-haiku-5-5" }) });
  bot.heard = (body) => body.health && health.push(body.health.running?.model);
  await bot.alarm();
  assert.equal(bot.sent.at(-1)[0].step, "Searching notes");
  assert.deepEqual(health, ["claude-haiku-5-5"]);
});
