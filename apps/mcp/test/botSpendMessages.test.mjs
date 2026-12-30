import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { countedBody } from "../../../packages/shared/src/answerUsage.cjs";

test("Messages holds the stop event until accounting succeeds, including a split stop line", async () => {
  let allow;
  const gate = new Promise(resolve => { allow = resolve; });
  const bytes = new TextEncoder();
  let source;
  const body = new ReadableStream({ start(controller) { source = controller; } });
  const reports = [];
  const reader = countedBody(body, async (_model, _usage, more) => { reports.push(more); await gate; }, { requireStop: true }).getReader();
  source.enqueue(bytes.encode('data: {"usage":{"cost":0.4}}\n\ndata: {"type":"message_'));
  await reader.read();
  source.enqueue(bytes.encode('stop"}\n\n'));
  let passed = false;
  const last = reader.read().then(() => { passed = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reports, [{ usd: 0.4 }]);
  assert.equal(passed, false);
  allow();
  await last;
  await reader.cancel();
  assert.equal(reports.length, 1);
});

test("Messages reports incomplete usage on early cancellation, and never releases a failed stop", async () => {
  const reports = [];
  const reader = countedBody(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('data: {"usage":{"cost":0.4}}\n\n')); } }), async (_model, _usage, more) => reports.push(more), { requireStop: true }).getReader();
  await reader.read();
  await reader.cancel();
  assert.deepEqual(reports, [{ usd: 0.4, incomplete: true }]);
  const stopped = new Response('data: {"type":"message_stop"}\n\n').body;
  await assert.rejects(countedBody(stopped, async () => { throw new Error("unconfirmed"); }, { requireStop: true }).getReader().read(), /unconfirmed/);
});

test("Messages waits across cancellation and keeps CR and multiline dispatch intact", async () => {
  for (const wire of ['data: {"type":"message_stop"}\r\r', 'data: {"type":\r\ndata: "message_stop"}\r\n\r\n']) {
    let allow;
    const gate = new Promise(resolve => { allow = resolve; });
    const reports = [];
    const reader = countedBody(new Response(wire).body, async (_, _usage, more) => {
      reports.push(more);
      await gate;
    }, { requireStop: true }).getReader();
    const read = reader.read();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(reports, [{}]);
    let cancelled = false;
    const cancel = reader.cancel().then(() => { cancelled = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cancelled, false);
    allow();
    await Promise.all([read, cancel]);
    assert.equal(reports.length, 1);
    const echoed = countedBody(new Response(wire).body, async () => {}, { requireStop: true });
    assert.equal(await new Response(echoed).text(), wire);
  }
  for (const wire of ['data: {"type":"message_stop"}\n', 'data: {"type":"message_start"}\n\n', 'event: {"type":"message_stop"}\n\n']) {
    const reports = [];
    const incomplete = countedBody(new Response(wire).body, async (_, _usage, more) => reports.push(more), { requireStop: true });
    await new Response(incomplete).text();
    assert.deepEqual(reports, [{ incomplete: true }]);
  }
});

test("Messages recognizes every split of CRLF plus LF and fails malformed usage closed", async () => {
  const wire = 'data: {"type":"message_stop"}\r\n\n';
  for (let width = 1; width <= wire.length; width++) {
    const src = new ReadableStream({ start(c) {
      for (let at = 0; at < wire.length; at += width) c.enqueue(new TextEncoder().encode(wire.slice(at, at + width)));
      c.close();
    } });
    const reports = [];
    const body = countedBody(src, async (_, _usage, more) => reports.push(more), { requireStop: true });
    assert.equal(await new Response(body).text(), wire);
    assert.deepEqual(reports, [{}]);
  }
  const reports = [];
  const src = new Response('data: {"usage":}\n\n' + wire).body;
  const body = countedBody(src, async (_, _usage, more) => reports.push(more), { requireStop: true });
  await assert.rejects(new Response(body).text(), /Malformed Messages event/);
  assert.deepEqual(reports, [{ incomplete: true }]);
});

test("Messages bounds lines and events, and cancels a stream after failed persistence", async () => {
  const huge = "a".repeat(1024 * 1024);
  for (const text of [huge + "a", "data: " + huge.slice(0, 600000) + "\ndata: " + huge.slice(0, 600000) + "\n"]) {
    const stream = countedBody(new Response(text).body, async () => {}, { requireStop: true });
    await assert.rejects(new Response(stream).text(), /too long/);
  }
  let cancelled = false;
  const src = new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode('data: {"type":"message_stop"}\r\r')); },
    cancel() { cancelled = true; },
  });
  const stream = countedBody(src, async () => { throw new Error("unconfirmed"); }, { requireStop: true });
  await assert.rejects(stream.getReader().read(), /unconfirmed/);
  assert.ok(cancelled);
});
