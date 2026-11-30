import { test } from "node:test";
import assert from "node:assert/strict";
import { findCanary, newestArrival, waitForCanary } from "./test-account-mail.mjs";

const TOKEN = "abcdefghijkl";

test("finds only the mail carrying this run's token", () => {
  const messages = [
    { subject: "123456 is your Context code" },
    { subject: "Context mail check zzzzzzzzzzzz" },
    { subject: `Context mail check ${TOKEN}`, timestamp: "2026-11-30T23:00:00Z" },
  ];
  assert.equal(findCanary(messages, TOKEN), messages[2]);
  assert.equal(findCanary(messages.slice(0, 2), TOKEN), null);
  assert.equal(findCanary(undefined, TOKEN), null);
});

test("refuses a token that is not one, so a blank token never matches anything", () => {
  assert.throws(() => findCanary([{ subject: "Context mail check " }], ""));
  assert.throws(() => findCanary([], "123456"));
});

test("says when the inbox last got mail", () => {
  assert.equal(
    newestArrival([{ timestamp: "2026-11-29T23:26:00Z" }, { timestamp: "2026-11-28T01:00:00Z" }, {}]),
    "2026-11-29T23:26:00.000Z",
  );
  assert.equal(newestArrival([]), null);
});

function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms) => { t += ms; } };
}

/** AgentMail with two inboxes; `messagesFor(inbox, call)` answers each listing. */
function agentmail(messagesFor, { inboxStatus = 200 } = {}) {
  const calls = { list: 0 };
  const fetchImpl = async (url) => {
    const path = new URL(url).pathname + new URL(url).search;
    if (path.startsWith("/v0/inboxes?")) {
      return new Response(JSON.stringify({ inboxes: [{ inbox_id: "other@example.test" }, { inbox_id: "cuj@example.test" }] }), { status: inboxStatus });
    }
    calls.list += 1;
    const inbox = decodeURIComponent(path.split("/")[3]);
    const answer = messagesFor(inbox, calls.list);
    return answer instanceof Response ? answer : new Response(JSON.stringify({ messages: answer }), { status: 200 });
  };
  return { fetchImpl, calls };
}

test("waits until the mail lands, in whichever inbox the key reaches", async () => {
  const { fetchImpl, calls } = agentmail((inbox, n) =>
    inbox === "cuj@example.test" && n >= 4 ? [{ subject: `Context mail check ${TOKEN}`, timestamp: "2026-11-30T23:01:00Z" }] : [],
  );
  const result = await waitForCanary({ key: "k", token: TOKEN, timeoutMs: 60_000, fetchImpl, ...clock() });
  assert.equal(result.arrived, true);
  assert.equal(calls.list, 4);
});

test("gives up at the deadline and reports the newest mail", async () => {
  const { fetchImpl } = agentmail(() => [{ subject: "old", timestamp: "2026-11-29T23:26:00Z" }]);
  const result = await waitForCanary({ key: "k", token: TOKEN, timeoutMs: 30_000, fetchImpl, ...clock() });
  assert.deepEqual(result, { arrived: false, newest: "2026-11-29T23:26:00.000Z" });
});

test("a refusal from AgentMail is reported, not retried", async () => {
  const { fetchImpl } = agentmail(() => [], { inboxStatus: 403 });
  const result = await waitForCanary({ key: "k", token: TOKEN, timeoutMs: 30_000, fetchImpl, ...clock() });
  assert.equal(result.refused, 403);
  const listing = agentmail(() => new Response("{}", { status: 401 }));
  const refused = await waitForCanary({ key: "k", token: TOKEN, timeoutMs: 30_000, fetchImpl: listing.fetchImpl, ...clock() });
  assert.equal(refused.refused, 401);
  assert.equal(listing.calls.list, 1);
});
