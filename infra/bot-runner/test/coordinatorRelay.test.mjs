/** One connection to Context for a whole coordinator run (SUPA-325): what a turn asks as it connects is fetched once. */
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { KEEP_MS, startRelay } from "../src/coordinatorRelay.mjs";

/** A Context that answers what `answer` says and keeps what it was asked. */
async function contextAnd(t, answer, options = {}) {
  const asked = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const message = JSON.parse(body);
    asked.push({ message, headers: req.headers });
    const { status = 200, ...rest } = await answer(message, asked.length);
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...rest }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const relay = await startRelay(`http://127.0.0.1:${server.address().port}/mcp`, options);
  t.after(() => relay.close());
  const post = (message, headers = {}, url = relay.url) => fetch(url, { method: "POST", headers: { Authorization: "Bearer placeholder", "Content-Type": "application/json", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", ...message }) });
  return { asked, relay, post };
}
const connect = async (post, id) => {
  const first = await (await post({ id, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
  assert.equal((await post({ method: "notifications/initialized" })).status, 202);
  return [first, await (await post({ id: id + 1, method: "tools/list" })).json()];
};

test("every turn after the first connects without a call to Context, with its own ids", async (t) => {
  const { asked, post } = await contextAnd(t, (m) => ({ result: { for: m.method } }));
  await connect(post, 1);
  assert.deepEqual(asked.map((a) => a.message.method), ["initialize", "tools/list"]);
  for (const id of [10, 20, 30]) assert.deepEqual(await connect(post, id), [
    { jsonrpc: "2.0", id, result: { for: "initialize" } }, { jsonrpc: "2.0", id: id + 1, result: { for: "tools/list" } }]);
  assert.equal(asked.length, 2);
});

test("turns that connect together ask once, and the answer is asked for again after a while", async (t) => {
  let at = 0;
  const { asked, post } = await contextAnd(t, () => ({ result: {} }), { now: () => at });
  await Promise.all([1, 2, 3].map((id) => post({ id, method: "tools/list" })));
  assert.equal(asked.length, 1);
  at = KEEP_MS;
  await post({ id: 4, method: "tools/list" });
  assert.equal(asked.length, 2);
});

test("every tool call goes through as it came, with the caller's own headers and none of the relay's", async (t) => {
  const { asked, post } = await contextAnd(t, (m) => ({ result: { said: m.params.arguments.text } }));
  const call = { method: "tools/call", params: { name: "write", arguments: { text: "h\u00e9llo" } } };
  for (const id of [1, 2]) assert.deepEqual(await (await post({ id, ...call }, { "Mcp-Method": "tools/call", Cookie: "a=b", "X-Other": "1" })).json(), { jsonrpc: "2.0", id, result: { said: "h\u00e9llo" } });
  assert.equal(asked.length, 2, "a call is never answered from what was kept");
  assert.equal(asked[0].headers.authorization, "Bearer placeholder");
  assert.equal(asked[0].headers["mcp-method"], "tools/call");
  assert.equal(asked[0].headers.cookie ?? asked[0].headers["x-other"], undefined);
});

test("a refusal or an error is never kept, nor one caller's answer given to another", async (t) => {
  const { asked, post } = await contextAnd(t, (_m, n) => (n === 1 ? { status: 401, error: { code: 1 } } : n === 2 ? { error: { code: 2 } } : { result: { n } }));
  assert.equal((await post({ id: 1, method: "tools/list" })).status, 401);
  assert.deepEqual((await (await post({ id: 2, method: "tools/list" })).json()).error, { code: 2 });
  assert.deepEqual((await (await post({ id: 3, method: "tools/list" })).json()).result, { n: 3 });
  assert.deepEqual((await (await post({ id: 4, method: "tools/list" }, { Authorization: "Bearer other" })).json()).result, { n: 4 });
  assert.equal(asked.length, 4);
});

test("a page in the box's browser can't call it, and a Context that is down is said so", async (t) => {
  const { asked, relay, post } = await contextAnd(t, () => ({ result: {} }));
  for (const path of ["/", "/mcp"]) assert.equal((await post({ id: 1, method: "tools/call" }, {}, new URL(path, relay.url).href)).status, 404);
  assert.equal((await fetch(relay.url)).status, 405);
  assert.equal(asked.length, 0);
  assert.match(relay.url, /^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]{36}$/);
  const down = await startRelay("http://127.0.0.1:1/mcp");
  t.after(() => down.close());
  assert.equal((await post({ id: 1, method: "tools/list" }, {}, down.url)).status, 502);
});
