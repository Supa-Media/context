import assert from "node:assert/strict";
import { test } from "node:test";
import { HOLD_MS, turnLine, turnWait } from "../src/codexLine.js";

const URL_ = "http://transport/backend-api/codex/responses";
const refusedBody = JSON.stringify({ error: { type: "rate_limit_error", code: "turn_rate_limit_exceeded", message: "for someone" } });
const refusal = () => new Response(refusedBody, { status: 429, headers: { "retry-after": "56" } });

/** A made-up clock and a ChatGPT that starts `room` turns in each minute it opens. */
function world({ room = 5, answer, latency = 0 } = {}) {
  let at = 0;
  let timers = [];
  const sent = [];
  const logs = [];
  const perMinute = new Map();
  const line = turnLine({ now: () => at, setTimer: (run, ms) => void timers.push({ at: at + ms, run }), clearTimer: () => {}, log: (fields) => logs.push(fields) });
  const forward = async (request) => {
    const minute = Math.floor(at / 60_000);
    const count = (perMinute.get(minute) ?? 0) + 1;
    perMinute.set(minute, count);
    const good = count <= room;
    sent.push({ at, name: request.headers.get("thread-id"), body: await request.text(), good });
    if (latency > 0) await new Promise((resolve) => timers.push({ at: at + latency, run: resolve }));
    return answer?.(request, sent.length) ?? (good ? new Response("ok") : refusal());
  };
  const settle = async () => {
    for (let i = 0; i < 60; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  return {
    sent, logs,
    ask(name, { bot = name, own = false, signal, headers = {}, body = `body ${name}` } = {}) {
      return line(new Request(URL_, { method: "POST", body, signal, headers: { "thread-id": name, ...headers } }), forward, { bot, own });
    },
    async run(ms) {
      const end = at + ms;
      await settle();
      for (;;) {
        const next = timers.filter((each) => each.at <= end).sort((a, b) => a.at - b.at)[0];
        if (next === undefined) break;
        timers = timers.filter((each) => each !== next);
        at = Math.max(at, next.at);
        next.run();
        await settle();
      }
      at = end;
    },
  };
}
const good = (w) => w.sent.filter((each) => each.good).map((each) => each.name);

test("turns past the limit wait for the next minute, each is started once with its own words, and few are refused", async () => {
  const w = world({ room: 3 });
  const asks = ["a", "b", "c", "d", "e", "f"].map((name) => w.ask(name));
  await w.run(HOLD_MS);
  assert.deepEqual((await Promise.all(asks)).map((each) => each.status), [200, 200, 200, 200, 200, 200]);
  assert.deepEqual(good(w).sort(), ["a", "b", "c", "d", "e", "f"]);
  assert.ok(w.sent.every((each) => each.body === `body ${each.name}`));
  // Three over the first time, before anyone had been refused, and one that tried before the minute was over.
  assert.ok(w.sent.length <= 10, `${w.sent.length} sent`);
});

test("one refusal stops everyone for as long as ChatGPT asks", async () => {
  const w = world({ room: 0 });
  const first = w.ask("a");
  await w.run(1000);
  const second = w.ask("b");
  await w.run(50_000);
  assert.equal(w.sent.length, 1);
  await w.run(HOLD_MS);
  assert.deepEqual([(await first).status, (await second).status], [429, 429]);
});

test("own turns go before every bot's helpers, two for each one of the rest, and bots take turns among them", async () => {
  const w = world({ answer: (_request, n) => (n === 1 ? refusal() : new Response("ok")) });
  const asks = [w.ask("stopper", { bot: "zero" })];
  await w.run(1000);
  for (const n of [1, 2, 3]) asks.push(w.ask(`h${n}`, { bot: `cloud${n}` }));
  for (const [name, bot] of [["a1", "a"], ["a2", "a"], ["a3", "a"], ["b1", "b"], ["b2", "b"]]) asks.push(w.ask(name, { bot, own: true }));
  await w.run(HOLD_MS);
  await Promise.all(asks);
  assert.deepEqual(w.sent.slice(1).map((each) => each.name), ["a1", "b1", "stopper", "a2", "b2", "h1", "a3", "h2", "h3"]);
});

test("bots take turns, and a bot's own turn goes before its helpers", async () => {
  // Every request refused keeps its place, so what is tried next shows the order.
  const w = world({ answer: (request) => (request.headers.get("thread-id") === "stopper" && w.sent.length === 1 ? refusal() : new Response("ok")) });
  const all = [w.ask("stopper", { bot: "zero" })];
  await w.run(1000);
  for (const name of ["h1", "h2", "h3"]) all.push(w.ask(name, { bot: "busy" }));
  all.push(w.ask("own", { bot: "busy", own: true }), w.ask("other", { bot: "quiet" }));
  await w.run(HOLD_MS);
  await Promise.all(all);
  assert.deepEqual(w.sent.slice(1).map((each) => each.name), ["own", "stopper", "other", "h1", "h2", "h3"]);
});

test("a bot that was refused goes before those that came after it", async () => {
  const w = world({ room: 5, latency: 1000 });
  const names = Array.from({ length: 20 }, (_, n) => `b${n}`);
  const asks = names.map((name) => w.ask(name));
  await w.run(HOLD_MS + 60_000);
  await Promise.all(asks);
  assert.deepEqual(good(w), names.slice(0, good(w).length));
  assert.ok(good(w).length >= 10, `${good(w).length} got in`);
});

test("a turn sent long ago doesn't put a bot behind one that is new here", async () => {
  for (const [ago, order] of [[30_000, ["stopper", "new", "old"]], [200_000, ["stopper", "old", "new"]]]) {
    const w = world({ answer: (request) => (request.headers.get("thread-id") === "stopper" && w.sent.at(-1).name === "stopper" && w.sent.filter((each) => each.name === "stopper").length === 1 ? refusal() : new Response("ok")) });
    await Promise.all([w.ask("first", { bot: "old" }), w.run(ago)]);
    const asks = [w.ask("stopper")];
    await w.run(1000);
    asks.push(w.ask("old", { bot: "old" }), w.ask("new", { bot: "new" }));
    await w.run(HOLD_MS);
    await Promise.all(asks);
    assert.deepEqual(w.sent.slice(2).map((each) => each.name), order, `${ago}`);
  }
});

test("one too large to keep goes straight on, also when it doesn't say its size", async () => {
  const w = world({ room: 0 });
  const first = w.ask("a");
  await w.run(1000);
  assert.equal((await w.ask("big", { body: "x".repeat(8 * 1024 * 1024 + 1) })).status, 429);
  assert.deepEqual(w.sent.map((each) => each.name), ["a", "big"]);
  await w.run(HOLD_MS);
  await first;
});

test("the line opens for several at once, without waiting for the first one's answer", async () => {
  let letGo;
  const slow = new Promise((resolve) => (letGo = resolve));
  let sent = 0;
  const line = turnLine();
  const asks = [1, 2, 3].map((n) => line(new Request(URL_, { method: "POST", body: "x", headers: { "thread-id": `${n}` } }), async () => {
    sent += 1;
    await slow;
    return new Response("ok");
  }, { bot: `${n}` }));
  for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent, 3);
  letGo();
  await Promise.all(asks);
});

test("a request whose caller has gone leaves the line and never reaches ChatGPT", async () => {
  const w = world({ room: 0 });
  const first = w.ask("a");
  await w.run(1000);
  const gone = new AbortController();
  const second = w.ask("b", { signal: gone.signal });
  await w.run(1000);
  gone.abort();
  await w.run(1000);
  assert.equal((await second).status, 499);
  await w.run(HOLD_MS);
  await first;
  assert.ok(w.sent.every((each) => each.name === "a"));
});

test("a request inside a turn, another path and a used-up plan pass as they are", async () => {
  const w = world({ room: 0, answer: (request) => (request.headers.has("x-codex-turn-state") ? new Response("inside") : null) });
  const first = w.ask("a");
  await w.run(1000);
  assert.equal(await (await w.ask("b", { headers: { "x-codex-turn-state": "s" } })).text(), "inside");
  await w.run(HOLD_MS);
  await first;
  const usedUp = JSON.stringify({ error: { type: "usage_limit_reached", resets_in_seconds: 7200 } });
  const plan = world({ answer: () => new Response(usedUp, { status: 429 }) });
  const said = plan.ask("a");
  await plan.run(1000);
  const response = await said;
  assert.deepEqual([response.status, await response.text(), response.headers.has("x-context-line"), plan.sent.length], [429, usedUp, false, 1]);
});

test("one held as long as it may be is handed the refusal, says that it waited, and its conversation keeps its place", async () => {
  const w = world({ answer: (_request, n) => (n <= 4 ? refusal() : new Response("ok")) });
  const first = w.ask("a", { bot: "one" });
  await w.run(HOLD_MS + 1000);
  const response = await first;
  assert.deepEqual([response.status, response.headers.get("x-context-line"), await response.text()], [429, "waited", refusedBody]);
  const late = w.ask("late", { bot: "one" });
  const back = w.ask("a", { bot: "one" });
  await w.run(HOLD_MS);
  await Promise.all([late, back]);
  assert.deepEqual(w.sent.slice(4).map((each) => each.name), ["a", "late"]);
});

test("one never sent is handed ChatGPT's own words, with nothing about anyone else", async () => {
  const w = world({ room: 0 });
  const first = w.ask("a", { bot: "one" });
  await w.run(60_000 - 2000);
  const asks = ["b", "c"].map((name) => w.ask(name, { bot: "one" }));
  await w.run(2 * HOLD_MS);
  await first;
  for (const response of await Promise.all(asks)) {
    const { error } = await response.json();
    assert.deepEqual([response.status, error.code, response.headers.get("x-context-line")], [429, "turn_rate_limit_exceeded", "waited"]);
    assert.ok(Number(response.headers.get("retry-after")) >= 1);
  }
  assert.doesNotMatch(JSON.stringify(w.logs), /body|someone|one"/);
  assert.ok(w.logs.some((each) => each.event === "codex_line" && each.waitMs > 0 && Number.isInteger(each.waiting)));
});

test("a line that breaks holds nobody", async () => {
  const line = turnLine({ setTimer: () => {
    throw new Error("broken");
  } });
  const response = await line(new Request(URL_, { method: "POST", body: "x" }), async (request) => new Response(await request.text()));
  assert.deepEqual([response.status, await response.text()], [200, "x"]);
});

test("what ChatGPT asks to wait", () => {
  assert.equal(turnWait(refusedBody, "56"), 56_000);
  assert.equal(turnWait(refusedBody, null), 60_000);
  assert.equal(turnWait(JSON.stringify({ error: { type: "usage_limit_reached" } }), "56"), null);
  assert.equal(turnWait("<html>", "56"), null);
});
