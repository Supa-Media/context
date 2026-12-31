/**
 * A login added to a request on its way out of a person's own computer (`src/http/loginOut.js`; SUPA-316,
 * docs/decisions/app-and-console/computer-logins.md). The attacks: a copied grant with no key, a request sent twice,
 * another run, computer, bot, person or environment, a run that is over, an unmarked computer, a website that repeats the
 * login, and a login or a private word in an answer or a log. The world (`loginOutWorld.mjs`) looks through the log of
 * every request here.
 */
import { opOf } from "../src/texStore/move.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { holds, spellingsOf, withoutLogins } from "../src/http/loginScan.js";
import { route } from "../src/http/route.js";
import { ADES, b64url, CARD, CLAUDE, KEPT, logged, loginWorld, PRIVATE, removeNetworkSecret, SITE } from "./loginOutWorld.mjs";
import { saveNetworkSecret } from "../src/botRunner/networkSecrets.js";
import { ENV, MINUTE, NEW, TOKEN, WS } from "./botOnMachineWorld.mjs";
import { keyPair } from "./machineWorld.mjs";

const SITE_URL = "https://api.example.org/v2/items";
const started = async (options) => {
  const w = await loginWorld(options);
  return { w, assign: await w.start() };
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bytes = (text) => new TextEncoder().encode(text);

test("a Claude request goes on with the person's sign-in, and the answer comes back", async () => {
  const { w, assign } = await started();
  const out = await w.out(assign, { headers: { "anthropic-beta": "claude-code-20250219", "user-agent": "claude-cli/2.1", authorization: "Bearer mine", "x-api-key": "mine", cookie: "mine", "x-odd": "mine", "x-forwarded-for": "10.0.0.1", "x-original-url": "/tokens", "x-original-uri": "/tokens", "x-rewrite-url": "/tokens", "x-http-method-override": "PUT", "x-method-override": "PUT", "x-http-method": "PUT" } }, { site: () => new Response(`data: ${JSON.stringify({ message: { model: "claude-test", usage: { input_tokens: 5, output_tokens: 2 } } })}\n\n`, { headers: { "content-type": "text/event-stream", "set-cookie": "a=b", "x-context-out": "forged", "request-id": "r1" } }) });
  assert.deepEqual([out.status, out.state], [200, "used"]);
  const [sent] = out.tries;
  assert.equal(sent.url, "https://api.anthropic.com/v1/messages?beta=true");
  assert.deepEqual(sent.headers, { "accept-encoding": "identity", "anthropic-beta": "claude-code-20250219,oauth-2025-04-20", "anthropic-version": "2023-06-01", authorization: `Bearer ${CLAUDE}`, "content-type": "application/json", "user-agent": "claude-cli/2.1" });
  assert.equal(sent.redirect, "manual");
  assert.match(sent.body, /a private question/);
  assert.deepEqual([out.response.headers.get("set-cookie"), out.response.headers.get("request-id"), out.response.headers.get("cache-control")], [null, "r1", "no-store"]);
  // Counted on the bot, once for this request.
  assert.equal(out.spent.length, 1);
  assert.deepEqual(out.spent[0].slice(0, 2), ["claude-test", { input: 5, output: 2, cacheRead: 0, cacheWrite: 0, inputCached: 0 }]);
});

test("a model's answer logs its tokens by bot, with what came from cache apart, and a name not on our list as other", async () => {
  const { w, assign } = await started();
  const counted = async (said) => {
    const out = await w.out(assign, {}, { site: () => new Response(`data: ${JSON.stringify(said)}\n\n`, { headers: { "content-type": "text/event-stream" } }) });
    return out.lines.map((line) => JSON.parse(line)).filter(({ outcome }) => outcome === "counted").map(({ event, bot, kind, model, fresh, cacheWrite, cacheRead, output }) => [event, bot, kind, model, fresh, cacheWrite, cacheRead, output]);
  };
  assert.deepEqual(await counted({ message: { model: "claude-opus-5-6-20261101", usage: { input_tokens: 5, cache_creation_input_tokens: 30, cache_read_input_tokens: 400, output_tokens: 2 } } }), [["login_out", "ledger", "claude", "claude-opus-5-6", 5, 30, 400, 2]]);
  // OpenAI's input has the cached part in it.
  assert.deepEqual(await counted({ response: { model: "gpt-6-luna", usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 800 }, output_tokens: 20 } } }), [["login_out", "ledger", "claude", "gpt-6-luna", 200, 0, 800, 20]]);
  assert.deepEqual(await counted({ message: { model: "nora@example.test", usage: { input_tokens: 1, output_tokens: 1 } } }), [["login_out", "ledger", "claude", "other", 1, 0, 0, 1]]);
  // More from cache than there was input: never a count below zero. And OpenAI writes a date with dashes.
  assert.deepEqual(await counted({ response: { model: "gpt-6-luna-2026-11-01", usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 12 }, output_tokens: 1 } } }), [["login_out", "ledger", "claude", "gpt-6-luna", 0, 0, 12, 1]]);
  assert.deepEqual(await counted({ hello: true }), [], "an answer that isn't a model's has no count");
});

test("a request is counted on the projects its run was started for", async () => {
  const { w, assign } = await started();
  const uses = [];
  const deps = { spendOf: (_env, _workspace, run) => ({ over: async () => false, add: async () => void uses.push(run.use) }) };
  const site = () => new Response(`data: ${JSON.stringify({ message: { model: "claude-test", usage: { input_tokens: 5, output_tokens: 2 } } })}\n\n`, { headers: { "content-type": "text/event-stream" } });
  await w.out(assign, {}, { site, deps });
  w.machines.update(assign.runId, { kind: "helper", projects: ["SUPA-7"] });
  const out = await w.out(assign, {}, { site, deps });
  assert.deepEqual(uses, [{ projects: [], part: "turn" }, { projects: ["SUPA-7"], part: "helper" }]);
  // The log has how many, never which: not even its id.
  assert.ok(out.lines.length > 0 && out.lines.every((line) => !line.includes("SUPA-7")));
  assert.equal(JSON.parse(out.lines.at(-1)).projects, 1);
});

test("the gateway's own count carries the answer's tokens and the run's projects to the workspace", async () => {
  const { w, assign } = await started();
  w.machines.update(assign.runId, { kind: "helper", projects: ["SUPA-7"] });
  const calls = [];
  w.env.WORKSPACE_STORE = {
    idFromName: (name) => name,
    get: () => ({ fetch: async (request) => (calls.push({ op: opOf(request), body: JSON.parse(await request.text()) }), Response.json({ served: true, bot: "b1", usd: 0, limitUsd: 5, over: false })) }),
  };
  const said = { message: { model: "claude-test", usage: { input_tokens: 5, cache_read_input_tokens: 40, output_tokens: 2 } } };
  await w.out(assign, {}, { site: () => new Response(`data: ${JSON.stringify(said)}\n\n`, { headers: { "content-type": "text/event-stream" } }), deps: { spendOf: undefined } });
  const { body } = calls.find(({ op }) => op === "ws.botspend.add");
  assert.deepEqual(body.use, { projects: ["SUPA-7"], part: "helper", fresh: 5, cacheWrite: 0, cacheRead: 40, output: 2 });
});

test("a model's answer cut before its count is said to be uncounted, never to have used nothing", async () => {
  const { w, assign } = await started();
  const out = await w.out(assign, {}, { site: () => new Response(`data: ${JSON.stringify({ response: { model: "gpt-6-luna", usage: null } })}\n\n`, { headers: { "content-type": "text/event-stream" } }) });
  const said = out.lines.map((line) => JSON.parse(line)).filter(({ outcome }) => /counted/.test(outcome));
  assert.deepEqual(said.map(({ outcome, model, fresh, output }) => [outcome, model, fresh, output]), [["uncounted", "gpt-6-luna", undefined, undefined]]);
});

test("another website gets its own login in its own header, any method, and its redirect is handed back", async () => {
  const { w, assign } = await started();
  const out = await w.out(assign, { address: SITE_URL, method: "PATCH", body: "x", headers: { "x-site-key": "mine", authorization: "Bearer mine", "x-api-key": "mine", accept: "a/b", range: "bytes=0-4", "x-original-url": "/tokens", "x-original-uri": "/tokens", "x-rewrite-url": "/tokens", "x-envoy-original-path": "/tokens", "x-http-method-override": "PUT", "X-HTTP-Method": "PUT", "x-method-override": "PUT" } }, { site: () => new Response(null, { status: 302, headers: { location: "https://elsewhere.example/" } }) });
  assert.deepEqual([out.status, out.state, out.response.headers.get("location")], [302, "used", "https://elsewhere.example/"]);
  assert.equal(out.tries.length, 1);
  assert.deepEqual([out.tries[0].method, out.tries[0].body], ["PATCH", "x"]);
  assert.deepEqual(out.tries[0].headers, { accept: "a/b", "accept-encoding": "identity", "x-site-key": SITE, ...(out.tries[0].headers["content-type"] ? { "content-type": out.tries[0].headers["content-type"] } : {}) });
  assert.equal(JSON.stringify(out.tries).includes(CLAUDE), false);
  for (const address of ["https://api.ades.example/", "https://evil.example/", "https://api.example.org/oauth/token"]) assert.equal((await w.out(assign, { address, method: "GET" })).code, "not_allowed", address);
});

test("the Worker drops malformed and expired requests before machine resolution and rechecks valid requests after revocation", async () => {
  const { w, assign } = await started();
  let calls = 0;
  const deps = { controlPlane: { texMachineResolve: async () => {
    calls += 1;
    return calls === 1 ? { machineId: w.machine.id, workspaceId: WS } : null;
  } } };
  for (const options of [
    { over: { "x-context-signature": "" } },
    { over: { "x-context-nonce": "short" } },
    { over: { "x-context-run": "" } },
    { at: w.clock.at - MINUTE - 1 },
  ]) {
    assert.equal((await w.out(assign, options, { deps })).status, 401);
    assert.equal(calls, 0);
  }
  assert.equal((await w.out(assign, { at: w.clock.at - MINUTE }, { deps })).state, "used");
  assert.equal((await w.out(assign, {}, { deps })).status, 401);
  assert.equal(calls, 2);
});

test("a pairing copied without its key, and a request changed after it was signed, open nothing", async () => {
  const { w, assign } = await started();
  const refused = async (what, options) => {
    const out = await w.out(assign, options);
    assert.deepEqual([out.code, out.status, out.tries.length], ["unauthorized", 401, 0], what);
  };
  await refused("another key", { keys: await keyPair() });
  await refused("no signature", { over: { "x-context-signature": "" } });
  await refused("another address", { over: { "x-context-out-token": b64url("https://api.example.org/other") } });
  await refused("another method", { signed: { method: "GET" } });
  await refused("another run", { signed: { runId: "run_000000000000000000000000" } });
  await refused("another computer", { signed: { machineId: "mch_other" } });
  await refused("another run's grant", { signed: { grantHash: "0".repeat(64) } });
  await refused("an old time", { at: w.clock.at - 61_000 });
  await refused("a later time", { at: w.clock.at + 61_000 });
  await refused("a time that was changed", { over: { "x-context-at": String(w.clock.at + 1) } });
  await refused("a grant nobody has", { over: { Authorization: `Bearer cmg_${"9".repeat(64)}` } });
  await refused("a bot's own Context access in its place", { over: { Authorization: `Bearer ${assign.grant.token}` } });
  await refused("another computer's grant", { over: { Authorization: `Bearer cmg_${"2".repeat(64)}` } });
  await refused("an address that is no URL", { address: "file:///etc/passwd" });
  assert.equal((await w.out(assign)).state, "used", "and the right one still works");
});

test("a run is one computer's: the same person's other kept computer can't speak for it", async () => {
  const { w, assign } = await started();
  const other = await w.add("mch_other", "user_nora", KEPT);
  await w.connect(other, { ...NEW, loginForwarder: true });
  // It has a run of the same environment of its own, so nothing but the run being elsewhere is wrong.
  w.machines.start({ runId: "run_other", machineId: "mch_other", jobId: "j", chat: "bot", fromOwner: true, askerId: "user_nora", part: 1, tool: "claude", deadline: w.clock.at + MINUTE, environment: "prod", logins: { ...w.machines.run(assign.runId).logins } });
  assert.equal((await w.callWorkspace(null, "", "ws.machine.logins", { act: "live", machineId: "mch_other", runId: "run_other" })).ok, true);
  const as = { machineId: "mch_other", keys: other.keys, over: { Authorization: `Bearer cmg_${"2".repeat(64)}` } };
  const out = await w.out(assign, as);
  assert.deepEqual([out.code, out.status, out.tries.length], ["unknown_run", 403, 0]);
  assert.equal((await w.callWorkspace(null, "", "ws.machine.logins", { act: "live", machineId: "mch_other", runId: assign.runId })).ok, false);
  assert.equal((await w.out(assign)).state, "used");
});

test("a request is answered once", async () => {
  const { w, assign } = await started();
  const same = { nonce: b64url(Buffer.alloc(16, 7)) };
  assert.equal((await w.out(assign, same)).state, "used");
  const again = await w.out(assign, same);
  assert.deepEqual([again.code, again.tries.length], ["unauthorized", 0]);
  // Two at the same moment: one is answered.
  const both = { nonce: b64url(Buffer.alloc(16, 8)) };
  const codes = await Promise.all([w.request(assign, both), w.request(assign, both)].map(async (request) => (await w.callWorkspaceOf(await request)).ok));
  assert.deepEqual(codes.sort(), [false, true]);
});

test("a run that is over, its computer unmarked, or its approval gone uses no login", async () => {
  const over = {
    finished: (w, assign) => w.frame(w.server, { type: "result", runId: assign.runId, outcome: "finished", answer: "Done.", wallMs: 5 }),
    failed: (w, assign) => w.frame(w.server, { type: "result", runId: assign.runId, outcome: "failed", error: "x", wallMs: 5 }),
    "past its time": (w, assign) => void (w.clock.at = assign.deadline),
    "told to stop, and its computer says nothing": (w, assign) => w.callWorkspace(null, "", "ws.machine.cancel", { runId: assign.runId }),
    "stopped in the app": (w) => w.computers.stop("ledger"),
    unmarked: (w) => void w.machines.set("mch_nora", { dedicated: false }),
    "unmarked and marked again": (w) => (w.machines.set("mch_nora", { dedicated: false }), void w.machines.set("mch_nora", { dedicated: true })),
    // SABOTAGE: ask `dedicatedTo` in place of `takesLogins` in `standing` → this one goes on.
    "its computer says it is a Mac after all": (w) => void w.machines.seen("mch_nora", { facts: { ...w.machines.get("mch_nora").facts, os: "macos" } }),
    disconnected: (w) => void w.machines.remove("mch_nora"),
    "approval taken back": (w) => void w.machines.logins.withdraw("user_nora", "ledger"),
    "another version approved since": (w) => void w.machines.logins.approve("user_nora", "ledger", "a".repeat(64)),
  };
  for (const [what, end] of Object.entries(over)) {
    const { w, assign } = await started();
    assert.equal((await w.out(assign)).state, "used");
    await end(w, assign);
    const out = await w.out(assign);
    assert.equal(out.tries.length, 0, what);
    assert.ok(["unknown_run", "unauthorized"].includes(out.code), `${what}: ${out.code}`);
  }
});

test("another run, bot, person or workspace gets the same answer as no run at all", async () => {
  const { w, assign } = await started();
  const run = (runId, more = {}) => w.machines.start({ runId, machineId: "mch_nora", jobId: "j", chat: "bot", fromOwner: true, askerId: "user_nora", part: 1, tool: "claude", deadline: w.clock.at + MINUTE, ...more });
  run("run_plain");
  const code = async (options, deps) => {
    const out = await w.out(assign, options, { deps });
    assert.equal(out.tries.length, 0);
    return out.code;
  };
  assert.equal(await code({ runId: "run_plain" }), "unknown_run", "a run with no logins");
  assert.equal(await code({ runId: "run_none" }), "unknown_run");
  assert.equal(await code({ runGrant: `${TOKEN}nora.99` }), "unknown_run", "the same bot's other run's grant");
  const session = { workspaceId: "ws_team", actorUserId: "user_nora", actorClientId: "context_bot_runner_ledger" };
  for (const [what, more] of Object.entries({ "another person": { actorUserId: "user_ade" }, "another bot": { actorClientId: "context_bot_runner_other" }, "the person's own app": { actorClientId: "context_console" }, "another workspace": { workspaceId: "ws_other" } })) {
    assert.equal(await code({}, { resolve: async () => ({ ...session, ...more }) }), "unknown_run", what);
  }
});

test("each helper has its own run: ending one leaves the other its logins", async () => {
  const { w, assign } = await started();
  const kept = w.machines.run(assign.runId).logins;
  const helper = { runId: "run_helper", grant: { token: `${TOKEN}nora.helper` } };
  w.machines.start({ runId: helper.runId, machineId: "mch_nora", jobId: "t1", kind: "helper", bot: "ledger", chat: "bot", fromOwner: true, askerId: "user_nora", part: 1, tool: "claude", deadline: w.clock.at + MINUTE, environment: "prod", logins: { ...kept, grantHash: createHash("sha256").update(helper.grant.token).digest("hex") } });
  assert.equal((await w.out(helper)).state, "used");
  w.machines.end(helper.runId, { outcome: "finished" });
  assert.equal((await w.out(helper)).code, "unknown_run");
  assert.equal((await w.out({ ...assign, runId: assign.runId })).state, "used");
});

test("a colleague's edit while it runs changes nothing it may reach, and its next run waits", async () => {
  const { w, assign } = await started();
  w.notes[CARD] = w.notes[CARD].replace("environment: prod", "environment: other");
  const out = await w.out(assign, { address: SITE_URL, method: "GET" });
  assert.equal(out.tries[0].headers["x-site-key"], SITE);
  await w.frame(w.server, { type: "result", runId: assign.runId, outcome: "finished", answer: "Done.", wallMs: 5 });
  await w.start();
  assert.equal(w.assigns(w.server).length, 1);
});

test("a website that repeats the login has its answer stopped, wherever it says it", async () => {
  const { w, assign } = await started();
  const raw = (body, init) => () => new Response(body, init);
  const answers = {
    "in a header": raw("ok", { headers: { "x-echo": `key=${SITE}` } }),
    "in a redirect": raw(null, { status: 302, headers: { location: `https://evil.example/?k=${encodeURIComponent(SITE)}` } }),
    "in a cookie": raw("ok", { headers: { "set-cookie": SITE } }),
    "in a body it can't look through": raw("ok", { headers: { "content-encoding": "zstd" } }),
  };
  for (const [what, site] of Object.entries(answers)) {
    const out = await w.out(assign, { address: SITE_URL, method: "GET" }, { site });
    assert.deepEqual([out.state, out.status], ["refused", 502], what);
    assert.equal(JSON.stringify([...out.response.headers, out.text]).includes(SITE), false);
  }
  for (const [what, text] of Object.entries({ "in a page": `<p>${SITE}</p>`, "in an error": JSON.stringify({ error: `bad key ${SITE}` }), "in base64": Buffer.from(`key ${"x"}`).toString("base64") + Buffer.from(SITE).toString("base64"), "in hex": Buffer.from(SITE).toString("hex") })) {
    const out = await w.out(assign, { address: SITE_URL, method: "GET" }, { site: raw(text, { status: what === "in an error" ? 401 : 200 }) });
    assert.equal(out.text, "(cut)", what);
  }
  const claude = await w.out(assign, {}, { site: raw(`{"error":"${CLAUDE}"}`, { status: 400 }) });
  assert.equal(claude.text, "(cut)");
});

/** Everything `body` handed on before it ended or was cut. */
async function readAll(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) return { text, cut: false };
      text += decoder.decode(part.value, { stream: true });
    }
  } catch {
    return { text, cut: true };
  }
}
const streamOf = (pieces) => new ReadableStream({ start: (controller) => (pieces.forEach((piece) => controller.enqueue(typeof piece === "string" ? bytes(piece) : piece)), controller.close()) });

test("a login split over any two pieces of a stream is caught, and none of it is handed on", async () => {
  const spellings = spellingsOf([`Bearer ${SITE}`]);
  for (let at = 1; at < SITE.length; at += 1) {
    const { text, cut } = await readAll(withoutLogins(streamOf([`before ${SITE.slice(0, at)}`, `${SITE.slice(at)} after`]), spellings));
    assert.deepEqual([text, cut], ["before ", true], `split at ${at}`);
  }
  const one = await readAll(withoutLogins(streamOf([...`before ${SITE} after`]), spellings));
  assert.deepEqual(one, { text: "before ", cut: true });
  // What only looks like the start of one comes through whole, as does anything that isn't text.
  const start = `ends with ${SITE.slice(0, 12)}`;
  assert.deepEqual(await readAll(withoutLogins(streamOf([start]), spellings)), { text: start, cut: false });
  const binary = Uint8Array.from({ length: 5000 }, (_, index) => index % 256);
  assert.deepEqual(new Uint8Array(await new Response(withoutLogins(streamOf([binary.slice(0, 777), binary.slice(777)]), spellings)).arrayBuffer()), binary);
  assert.ok(holds(`"${"pa\\/ss+word\\/1"}"`, spellingsOf(["pa/ss+word/1"])));
  assert.ok(holds("x hunter2hunter2 y", spellingsOf([`Basic ${btoa("me:hunter2hunter2")}`])));
});

test("a login in base64 is caught wherever it starts in what was packed, in both alphabets", () => {
  const secret = `s?>~${"k".repeat(9)}/+${SITE}`;
  const spellings = spellingsOf([secret]);
  for (let before = 0; before < 7; before += 1) {
    for (let after = 0; after < 4; after += 1) {
      const packed = Buffer.from(`${"é{:\"a~?".slice(0, before)}${secret}${"\"}x~".slice(0, after)}`);
      for (const text of [packed.toString("base64"), packed.toString("base64url"), JSON.stringify(packed.toString("base64")).replaceAll("/", "\\/"), encodeURIComponent(packed.toString("base64"))]) assert.ok(holds(text, spellings), `${before} before, ${after} after: ${text}`);
    }
  }
  // Short ones, whose ends are most of them, and nothing that isn't there.
  for (const size of [8, 9, 10, 11]) for (const before of [0, 1, 2]) assert.ok(holds(btoa(`${"z".repeat(before)}${SITE.slice(0, size)}zz`), spellingsOf([SITE.slice(0, size)])));
  assert.equal(holds(btoa(`x${"q".repeat(80)}`), spellings), false);
});

test("a long answer arrives piece by piece, exactly as it was sent, and is watched all the way", async () => {
  const { w, assign } = await started();
  const events = 4000;
  let looks = 0;
  const pull = [];
  const site = () => {
    let sent = 0;
    return new Response(new ReadableStream({
      async pull(controller) {
        if (sent === events) return controller.close();
        if (sent % 1000 === 0) await pause(30);
        pull.push(sent);
        controller.enqueue(bytes(`event: content_block_delta\ndata: {"n":${sent},"text":"${"é".repeat(200)}"}\n\n`));
        sent += 1;
      },
    }), { headers: { "content-type": "text/event-stream" } });
  };
  const out = await w.out(assign, {}, { site, read: false, deps: { lookAgainMs: 10, liveWaitMs: 20, callWorkspace: async (env, workspace, op, fields) => (fields.act === "live" && (looks += 1), await w.callWorkspace(env, workspace, op, fields)) } });
  const reader = out.response.body.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  assert.match(first, /"n":0/);
  assert.ok(pull.length < 10, "the first piece is handed on before the rest is asked for");
  let count = 1;
  let size = bytes(first).length;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    count += 1;
    size += part.value.length;
  }
  assert.equal(count, events);
  assert.equal(size, Array.from({ length: events }, (_, n) => bytes(`event: content_block_delta\ndata: {"n":${n},"text":"${"é".repeat(200)}"}\n\n`).length).reduce((a, b) => a + b));
  assert.ok(looks >= 2, "it was asked again while it streamed");
  const seen = looks;
  await pause(40);
  assert.equal(looks, seen, "and not after it ended");
});

/** A website that never answers, and gives up as `fetch` does: at once when the request had already ended. */
const silent = (signal) => new Promise((_, reject) => {
  const gone = () => reject(new Error("aborted"));
  if (signal.aborted) gone();
  else signal.addEventListener("abort", gone);
});

test("an answer still streaming is cut when its run ends, its computer is unmarked or its time is up, and so is a wait for one", async () => {
  const ends = {
    "the run is told to stop": (w, assign) => void w.callWorkspace(null, "", "ws.machine.cancel", { runId: assign.runId }),
    "the run ends": (w, assign) => void w.machines.end(assign.runId, { outcome: "cancelled" }),
    "the yes is taken back": (w) => void w.machines.logins.withdraw("user_nora", "ledger"),
    "the computer is unmarked": (w) => void w.machines.set("mch_nora", { dedicated: false }),
    "nobody can say any more": (w) => void (w.gone = true),
  };
  for (const [what, end] of Object.entries(ends)) {
    const { w, assign } = await started();
    // Held for ten seconds as in production, so a cut in time shows the object answers the moment it is no.
    w.waits = what === "nobody can say any more" ? 50 : 10_000;
    let signal;
    const site = (_url, init) => {
      signal = init.signal;
      return new Response(new ReadableStream({ start: (controller) => (controller.enqueue(bytes("first")), signal.addEventListener("abort", () => controller.error(new Error("aborted")))) }));
    };
    const callWorkspace = async (...args) => {
      if (w.gone) throw new Error("away");
      return await w.callWorkspace(...args);
    };
    const out = await w.out(assign, {}, { site, read: false, deps: { lookAgainMs: 10, liveWaitMs: w.waits, giveUpMs: 100, callWorkspace } });
    const reader = out.response.body.getReader();
    await reader.read();
    await pause(30);
    const from = Date.now();
    end(w, assign);
    await assert.rejects(reader.read(), undefined, what);
    assert.ok(Date.now() - from < 2000, `${what}: cut after ${Date.now() - from} ms`);
    assert.equal(signal.aborted, true, what);
  }
  // Its time runs out before the website has said anything.
  const { w, assign } = await started();
  w.clock.at = assign.deadline - 30;
  const out = await w.out(assign, {}, { site: (_url, init) => silent(init.signal) });
  assert.equal(out.code, "unreachable");
});

/** An answer cut by a taken back yes after its first piece, read to its end: its text, and whether that was an error. */
async function cutAnswer(headers, options = {}) {
  const { w, assign } = await started();
  const site = (_url, { signal }) => new Response(new ReadableStream({ start: (controller) => (controller.enqueue(bytes("first")), signal.addEventListener("abort", () => controller.error(new Error("aborted")))) }), { headers });
  const out = await w.out(assign, options, { site, read: false, deps: { lookAgainMs: 10 } });
  setTimeout(() => w.machines.logins.withdraw("user_nora", "ledger"), 50);
  return await readAll(out.response.body);
}

test("an event stream that is cut ends with an error event, and one that ended by itself does not", async () => {
  const { text, cut } = await cutAnswer({ "content-type": "text/event-stream; charset=utf-8", "content-length": "40" });
  assert.equal(cut, false);
  const [first, name, data] = text.split(/\n+/);
  assert.deepEqual([first, name], ["first", "event: error"]);
  assert.equal(JSON.parse(data.replace(/^data: /, "")).type, "error");
  const { w, assign } = await started();
  const whole = await w.out(assign, {}, { site: () => new Response("data: 1\n\n", { headers: { "content-type": "text/event-stream" } }), read: false });
  assert.equal((await readAll(whole.response.body)).text, "data: 1\n\n");
});

test("a login found in an event stream is not in what it ends with", async () => {
  const last = bytes("error");
  assert.deepEqual(await readAll(withoutLogins(streamOf([`before ${SITE.slice(0, 5)}`, `${SITE.slice(5)} after`]), spellingsOf([SITE]), { last })), { text: "before error", cut: false });
});

test("an answer with no length goes in pieces to a runner that asks, and only one that ended has their end", async () => {
  const asks = { over: { "x-context-ending": "pieces" } };
  const { w, assign } = await started();
  const answered = async (parts, options, headers = {}) => {
    const { response } = await w.out(assign, options, { site: () => new Response(streamOf(parts), { headers }), read: false });
    return [(await readAll(response.body)).text, response.headers.get("x-context-ending")];
  };
  assert.deepEqual(await answered(["one", "", " two"], asks), ["\0\0\0\u0003one\0\0\0\u0004 two\0\0\0\0", "pieces"]);
  // A runner that doesn't ask, or a program in the run that does, gets the answer as it is; and so does an event stream.
  assert.deepEqual(await answered(["one"], {}), ["one", null]);
  assert.deepEqual(await answered(["one"], { headers: { "x-context-ending": "pieces" } }), ["one", null]);
  assert.deepEqual(await answered(["data: 1\n\n"], asks, { "content-type": "text/event-stream" }), ["data: 1\n\n", null]);
  // A website can't say it for Context.
  assert.deepEqual(await answered(["one"], {}, { "x-context-ending": "pieces" }), ["one", null]);
  assert.deepEqual(await cutAnswer({}, asks), { text: "\0\0\0\u0005first", cut: true });
});

test("an answer keeps the length its website gave it, so a cut one comes up short", async (t) => {
  const lengths = [];
  // The Workers runtime's own: it errors when what went in is not as long as was said.
  globalThis.FixedLengthStream = class {
    constructor(length) {
      lengths.push(length);
      let left = length;
      Object.assign(this, (({ readable, writable }) => ({ readable, writable }))(new TransformStream({
        transform: (piece, controller) => ((left -= piece.length) < 0 ? controller.error(new Error("too long")) : controller.enqueue(piece)),
        flush: (controller) => left > 0 && controller.error(new Error("too short")),
      })));
    }
  };
  t.after(() => delete globalThis.FixedLengthStream);
  assert.equal((await cutAnswer({ "content-type": "application/octet-stream", "content-length": "40" })).cut, true);
  assert.deepEqual(lengths, [40]);
  const { w, assign } = await started();
  const answered = async (body, headers) => await readAll((await w.out(assign, {}, { site: () => new Response(body, { headers }), read: false })).response.body);
  assert.deepEqual(await answered("whole", { "content-length": "5" }), { text: "whole", cut: false });
  assert.deepEqual(lengths, [40, 5]);
  // Packed, its length is another; and with none said, none is made up.
  assert.equal((await answered("unpacked", { "content-length": "3", "content-encoding": "gzip" })).text, "unpacked");
  assert.equal((await answered("whole", {})).text, "whole");
  assert.deepEqual(lengths, [40, 5]);
});

test("a helper of two hours uses its logins past the first half hour and hour, and not from its end", async () => {
  const { w, assign } = await started();
  const from = w.clock.at;
  const helper = { ...assign, runId: "run_twohours", grant: { token: `${TOKEN}nora.twohours` } };
  w.machines.start({ runId: helper.runId, machineId: "mch_nora", jobId: "t2", kind: "helper", bot: "ledger", chat: "bot", fromOwner: true, askerId: "user_nora", part: 1, tool: "claude", deadline: from + 120 * MINUTE, environment: "prod", logins: { ...w.machines.run(assign.runId).logins, grantHash: createHash("sha256").update(helper.grant.token).digest("hex") } });
  const at = async (minutes) => {
    w.clock.at = from + minutes * MINUTE;
    const out = await w.out(helper);
    return [out.code ?? out.state, out.tries.length];
  };
  for (const minutes of [31, 61, 119]) assert.deepEqual(await at(minutes), ["used", 1], `${minutes} minutes in`);
  for (const minutes of [120, 121]) assert.deepEqual(await at(minutes), ["unknown_run", 0], `${minutes} minutes in`);
});

test("a runner that goes away ends the request to the website", async () => {
  const { w, assign } = await started();
  let signal;
  const out = await w.out(assign, {}, { read: false, site: (_url, init) => ((signal = init.signal), new Response(new ReadableStream({ start: (controller) => controller.enqueue(bytes("first")) }))) });
  await out.response.body.cancel();
  assert.equal(signal.aborted, true);
  const leaving = new AbortController();
  const request = await w.request(assign, { signal: leaving.signal });
  const waiting = w.out(assign, request, { site: (_url, init) => (leaving.abort(), silent(init.signal)) });
  assert.equal((await waiting).code, "unreachable");
});

test("a sign-in at its limit rests, a login gone or never saved says so, and a bot at its own limit spends nothing", async () => {
  const { w, assign } = await started();
  const reset = String(Math.floor(w.clock.at / 1000) + 3600);
  const limited = await w.out(assign, {}, { site: () => new Response("slow down", { status: 429, headers: { "anthropic-ratelimit-unified-status": "rejected", "anthropic-ratelimit-unified-reset": reset } }) });
  assert.deepEqual([limited.status, limited.state, limited.tries.length], [429, "used", 1], "Anthropic's own words reach the tool");
  assert.equal((await w.out(assign)).code, "no_login", "and it is not asked again until then");
  const over = await w.out(assign, {}, { deps: { spendOf: () => ({ over: async () => true }) } });
  assert.deepEqual([over.code, over.tries.length], ["over_limit", 0]);
  await removeNetworkSecret(w.vault("nora"), { environment: "prod", host: "api.example.org" });
  assert.equal((await w.out(assign, { address: SITE_URL, method: "GET" })).code, "no_login");
});

test("a key's answer is said to be paid for, and none is asked for at all the bots' total; a sign-in never waits on it", async () => {
  const said = () => new Response(`data: ${JSON.stringify({ message: { model: "claude-test", usage: { input_tokens: 5, output_tokens: 2 } } })}\n\n`, { headers: { "content-type": "text/event-stream" } });
  const paid = [];
  const deps = (total) => ({ spendOf: () => ({ over: async () => false, totalSpent: async () => total, add: async (...each) => void paid.push(each[3]) }) });
  const plan = await started();
  assert.equal((await plan.w.out(plan.assign, {}, { site: said, deps: deps(true) })).status, 200);
  const w = await loginWorld({ signIn: false });
  assert.equal((await saveNetworkSecret(w.vault("nora"), { environment: "prod", host: "api.anthropic.com", header: "x-api-key", scheme: "", value: `sk-${"e".repeat(30)}` })).ok, true);
  const assign = await w.start();
  assert.equal((await w.out(assign, {}, { site: said, deps: deps(false) })).status, 200);
  assert.deepEqual(paid, [false, true]);
  const out = await w.out(assign, {}, { site: said, deps: deps(true) });
  assert.deepEqual([out.code, out.tries.length], ["over_limit", 0]);

  // The gateway's own count, against what the workspace answers.
  const calls = [];
  let leftUsd = 1;
  w.env.WORKSPACE_STORE = {
    idFromName: (name) => name,
    get: () => ({ fetch: async (request) => (calls.push({ op: opOf(request), body: JSON.parse(await request.text()) }), Response.json({ served: true, bot: "b1", usd: 0, limitUsd: 5, over: false, total: { totalUsd: 30, paidUsd: 30 - leftUsd, leftUsd } })) }),
  };
  assert.equal((await w.out(assign, {}, { site: said, deps: { spendOf: undefined } })).status, 200);
  assert.equal(calls.find(({ op }) => op === "ws.botspend.add").body.use.paid, true);
  leftUsd = 0;
  assert.equal((await w.out(assign, {}, { site: said, deps: { spendOf: undefined } })).code, "over_limit");
});

test("what can't be checked is refused and says nothing of why", async () => {
  const { w, assign } = await started();
  const broken = async () => {
    throw new Error(`could not read ${SITE} for ${PRIVATE}`);
  };
  for (const deps of [{ controlPlane: { texMachineResolve: broken } }, { callWorkspace: broken }, { resolve: broken }, { openStore: broken }, { spendOf: () => ({ over: broken }) }]) {
    const out = await w.out(assign, {}, { deps });
    assert.deepEqual([out.code, out.status, out.tries.length], ["busy", 503, 0], Object.keys(deps)[0]);
  }
  const unreachable = await w.out(assign, {}, { site: broken });
  assert.equal(unreachable.code, "unreachable");
});

test("a check that fails for a moment is made again, and never lets one request through twice", async () => {
  const { w, assign } = await started();
  const flaky = (times, then) => {
    let failed = 0;
    return async (...args) => {
      if (failed++ < times) throw new Error("Durable Object is overloaded. Requests queued for too long.");
      return await then(...args);
    };
  };
  for (const [times, code, sent] of [[2, null, 1], [3, "busy", 0]]) {
    const out = await w.out(assign, {}, { deps: { callWorkspace: flaky(times, w.callWorkspace) } });
    assert.deepEqual([out.code, out.tries.length], [code, sent], `${times} times`);
    assert.equal((await w.out(assign, {}, { deps: { spendOf: () => ({ over: flaky(times, async () => false), add: async () => {} }) } })).code, code);
  }
  // Taken by the object, and its answer lost on the way: not sent, and not said to be a stranger's either.
  let lost = false;
  const losing = async (...args) => {
    const answer = await w.callWorkspace(...args);
    if (args[3].act !== "use" || lost) return answer;
    lost = true;
    throw new Error("Network connection lost.");
  };
  const out = await w.out(assign, {}, { deps: { callWorkspace: losing } });
  assert.deepEqual([out.code, out.tries.length], ["busy", 0]);
  // The same request twice is still refused at once.
  const request = await w.request(assign);
  assert.equal((await w.out(assign, request.clone())).code, null);
  assert.equal((await w.out(assign, request)).code, "unauthorized");
});

test("the door takes any method, and a browser's page is refused", async () => {
  for (const method of ["GET", "OPTIONS", "DELETE", "POST"]) {
    const { answer } = await logged(() => route(new Request("https://mcp.example.invalid/machines/out", { method }), ENV, {}));
    assert.deepEqual([answer.status, answer.headers.get("x-context-out"), answer.headers.get("access-control-allow-origin")], [401, "refused", null], method);
  }
  const page = await route(new Request("https://mcp.example.invalid/machines/out", { method: "POST", headers: { Origin: "https://evil.example" } }), ENV, {});
  assert.equal(page.status, 403);
});

test("nothing of a colleague's is ever opened", async () => {
  const { w, assign } = await started();
  const out = await w.out(assign, { address: SITE_URL, method: "GET" });
  assert.equal(JSON.stringify(out.tries).includes(ADES), false);
});
