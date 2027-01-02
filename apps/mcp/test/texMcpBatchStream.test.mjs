/**
 * A batch's answers streamed as each call finishes (`src/http/texMcpBatch.js` `streamBatch`, the contract's
 * `texContract/doorBatch.cjs` STREAMED ANSWERS, since 0.10.0).
 *
 * A batch answered as one JSON body waits for its slowest call, so a fast call beside a slow one, and the step Tex
 * chains after it, waited too (tex#139's group history: 1.2 s to 2.4 s at p50, 2026-11-30). Streamed, each call's
 * answer goes as soon as it has answered and what it marked on the turn is kept. These checks are that timing, that
 * no answer leaves before its marks are kept (and is withheld when they cannot be), that each raised ask reaches Tex
 * once, that the count stays the batch's, and that a caller that does not ask for the stream gets JSON as before.
 */
/*
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-30).
 *
 *   `streamBatch` answering only after `Promise.all` (every line held to the end)
 *     → "a slow call beside a fast one holds back neither the fast answer nor the step chained after it" fails
 *   the save's failure ignored in `keep` (the answer sent anyway)
 *     → "an answer whose marks cannot be kept is withheld" fails
 *   `handed` never moved on (every answer carries every ask raised so far)
 *     → "each raised ask reaches Tex once, on the first answer after it was kept" fails
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { TEX_MCP_BATCH_PATH, TEX_MCP_CALL_PATH, serveTexMcp } from "../src/http/texMcpDoor.js";
import { BATCH_METHOD, STREAM_CONTENT_TYPE } from "../../../packages/shared/src/texContract/doorBatch.cjs";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub, createS3Backend } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { notesOnObjects } from "./objectHomes.mjs";

const S3_ENDPOINT = "https://s3.example-tex-stream.test";
const DEV_TOKEN = `cat_texstream_dev_${"0".repeat(21)}`;
const EVE_TOKEN = `cat_texstream_eve_${"1".repeat(21)}`;
const DEV_SECRET = "DEV-STREAM-MARKER the launch is on the ninth";
const baseEnv = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };

function storage(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLETS",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLETS",
    forcePathStyle: true,
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true, serverSideCopy: "same-store" },
    status: "active",
  };
}

let stub;
let restoreS3;
before(async () => {
  const s3 = createS3Backend(S3_ENDPOINT);
  restoreS3 = s3.install();
  stub = createControlPlaneStub();
  stub.install();
  stub.serveTreesFrom(null, { s3 });
  notesOnObjects(stub, baseEnv);
  stub.addWorkspace("ws_texstream_dev", "texstreamdev", storage("texstream-dev"));
  stub.addWorkspace("ws_texstream_eve", "texstreameve", storage("texstream-eve"));
  s3.bucketFor("texstream-dev").set("index.md", { body: "# Dev", etag: "d0" });
  s3.bucketFor("texstream-dev").set("projects/secret.md", { body: `# Secret\n\n${DEV_SECRET}\n`, etag: "d1" });
  s3.bucketFor("texstream-dev").set("projects/other.md", { body: "# Other\n\nplain words\n", etag: "d2" });
  s3.bucketFor("texstream-eve").set("index.md", { body: "# Eve", etag: "e0" });
  const scopes = ["context:read", "context:write", "context:private"];
  await stub.addGrant({ workspaceId: "ws_texstream_dev", role: "owner", userId: "user_texstream_dev", accessToken: DEV_TOKEN, scopes, clientId: "context_texts" });
  await stub.addGrant({ workspaceId: "ws_texstream_eve", role: "owner", userId: "user_texstream_eve", accessToken: EVE_TOKEN, scopes, clientId: "context_texts" });
});
after(() => {
  stub?.restore?.();
  restoreS3?.();
});

const words = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");
const batch = (calls, _meta, stream = true) => ({ jsonrpc: "2.0", id: 9, method: BATCH_METHOD, params: { calls, ...(_meta ? { _meta } : {}), ...(stream ? { stream: true } : {}) } });
const fetchCall = (id, extra = {}) => ({ kind: "call", name: "fetch", arguments: { id, ...extra } });

function timed() {
  const points = [];
  return {
    MCP_ENTRY: { writeDataPoint: (point) => points.push(point) },
    count: (name) => points.filter((point) => point.blobs[2] === name).reduce((sum, point) => sum + point.doubles[2], 0),
  };
}

/** A request to the door, its response as it came: `next()` is its next line, null once it ends. */
async function open(path, token, body, { env = baseEnv, tools } = {}) {
  const { ctx, settle } = createWorkerCtx();
  const response = await serveTexMcp(
    new Request(`https://context-mcp.binding${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    env,
    ctx,
    tools ? { tools } : undefined,
  );
  let reader = null;
  const decoder = new TextDecoder();
  let buffered = "";
  const next = async () => {
    for (;;) {
      const end = buffered.indexOf("\n");
      if (end >= 0) {
        const line = buffered.slice(0, end);
        buffered = buffered.slice(end + 1);
        return JSON.parse(line);
      }
      reader ??= response.body.getReader();
      const { value, done } = await reader.read();
      if (done) {
        // A JSON answer (a single call's, or a batch not streamed) ends without a newline.
        const last = buffered.trim();
        buffered = "";
        return last === "" ? null : JSON.parse(last);
      }
      buffered += decoder.decode(value, { stream: true });
    }
  };
  const all = async () => {
    const lines = [];
    for (let line = await next(); line !== null; line = await next()) lines.push(line);
    await settle();
    return lines;
  };
  return { response, next, all, settle };
}

test("a streamed batch answers each call as it would alone, then done", async () => {
  const asked = await open(TEX_MCP_BATCH_PATH, DEV_TOKEN, batch([fetchCall("projects/secret.md"), { kind: "list" }, fetchCall("projects/other.md")]));
  assert.equal(asked.response.status, 200);
  assert.equal(asked.response.headers.get("Content-Type"), STREAM_CONTENT_TYPE);
  const lines = await asked.all();
  assert.deepEqual(lines.at(-1), { done: true });
  const by = Object.fromEntries(lines.slice(0, -1).map((line) => [line.at, line]));
  assert.deepEqual(Object.keys(by).sort(), ["0", "1", "2"]);
  assert.ok(words(by[0].result).includes(DEV_SECRET));
  assert.ok(Array.isArray(by[1].result.tools) && by[1].result.tools.length > 0);
  assert.ok(words(by[2].result).includes("plain words"));
});

test("a slow call beside a fast one holds back neither the fast answer nor the step chained after it", async () => {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const tools = {
    async call(params) {
      if (params.arguments.id === "slow.md") await held;
      return { content: [{ type: "text", text: params.arguments.id }] };
    },
    action: async () => ({}),
    list: async () => [],
  };
  const fanOut = await open(TEX_MCP_BATCH_PATH, DEV_TOKEN, batch([fetchCall("slow.md"), fetchCall("fast.md")], { turn: "turn-stream-0001" }), { tools });
  const first = await fanOut.next();
  assert.equal(first.at, 1, "the fast call answers first");
  assert.equal(words(first.result), "fast.md");
  // The step Tex chains on the fast answer: a request of its own, answered while the slow call still runs.
  const chained = await open(TEX_MCP_BATCH_PATH, DEV_TOKEN, batch([fetchCall("chained.md")], { turn: "turn-stream-0001" }), { tools });
  const lines = await chained.all();
  assert.equal(words(lines[0].result), "chained.md");
  assert.deepEqual(lines.at(-1), { done: true });
  release();
  const rest = await fanOut.all();
  assert.equal(rest[0].at, 0);
  assert.equal(words(rest[0].result), "slow.md");
  assert.deepEqual(rest.at(-1), { done: true });
});

test("the turn's marks go on each tool answer once kept, and each raised ask reaches Tex once, on the first answer after it was kept", async () => {
  let asks = 0;
  const tools = {
    async call(params, store, session) {
      session.egress.ledger.untrusted = true;
      session.egress.ledger.asked.push({ id: `ask-${++asks}`, tool: params.name });
      return { content: [{ type: "text", text: params.arguments.id }] };
    },
    action: async () => ({ done: true }),
    list: async () => [],
  };
  const lines = await (await open(TEX_MCP_BATCH_PATH, DEV_TOKEN, batch([fetchCall("a.md"), { kind: "action", name: "tex_asks", arguments: { action: "list" } }, fetchCall("b.md")], { turn: "turn-stream-0002" }), { tools })).all();
  const answers = lines.filter((line) => line.at !== undefined);
  const toolAnswers = answers.filter((line) => line.at !== 1);
  for (const line of toolAnswers) assert.equal(line.result._meta.untrusted, true);
  const handed = toolAnswers.flatMap((line) => (line.result._meta.asked ?? []).map((record) => record.id));
  assert.deepEqual(handed.sort(), ["ask-1", "ask-2"], "every ask once, none twice");
  assert.deepEqual(answers.find((line) => line.at === 1).result, { done: true }, "an action's answer carries no turn marks");
  // What was handed is what the turn keeps: a single call of the same turn reads the asks back as already raised.
  const again = await open(TEX_MCP_CALL_PATH, DEV_TOKEN, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "fetch", arguments: { id: "c.md" }, _meta: { turn: "turn-stream-0002" } } }, { tools });
  const [single] = await again.all();
  assert.deepEqual(single.result._meta.asked.map((record) => record.id), ["ask-3"], "the kept asks are not raised again");
});

test("an answer whose marks cannot be kept is withheld, as a single request's would be", async () => {
  const tools = {
    async call(params, store, session) {
      session.egress.ledger.untrusted = true;
      // The turn's record can no longer be written.
      store.put = async () => {
        throw new Error("store down");
      };
      return { content: [{ type: "text", text: `READ ${params.arguments.id}` }] };
    },
    action: async () => ({}),
    list: async () => [],
  };
  const lines = await (await open(TEX_MCP_BATCH_PATH, DEV_TOKEN, batch([fetchCall("a.md"), fetchCall("b.md")], { turn: "turn-stream-0003" }), { tools })).all();
  const answers = lines.filter((line) => line.at !== undefined);
  assert.equal(answers.length, 2);
  for (const line of answers) {
    assert.equal(line.result.isError, true);
    assert.ok(!words(line.result).includes("READ"), words(line.result));
  }
});

test("a streamed batch of three opens one binding and one turn, and saves the turn at most once when nothing changed", async () => {
  const one = timed();
  await (await open(TEX_MCP_BATCH_PATH, DEV_TOKEN, batch([fetchCall("projects/secret.md"), fetchCall("projects/other.md"), fetchCall("index.md")], { turn: "turn-stream-0004" }), { env: { ...baseEnv, MCP_ENTRY: one.MCP_ENTRY } })).all();
  assert.equal(one.count("cp:/gateway/binding"), 1);
  assert.equal(one.count("turn"), 1);
  assert.ok(one.count("turn_save") <= 1, `saved ${one.count("turn_save")} times`);
  assert.equal(one.count("answer"), 3);
});

test("a caller that does not ask for the stream gets the whole batch as JSON, as before", async () => {
  const asked = await open(TEX_MCP_BATCH_PATH, DEV_TOKEN, batch([fetchCall("projects/other.md")], undefined, false));
  assert.match(asked.response.headers.get("Content-Type") ?? "", /application\/json/);
  const body = JSON.parse(await new Response(asked.response.body).text());
  await asked.settle();
  assert.ok(words(body.result.answers[0].result).includes("plain words"));
});

test("another person's streamed batch is refused Dev's workspace by name and never reads Dev's note", async () => {
  const lines = await (await open(TEX_MCP_BATCH_PATH, EVE_TOKEN, batch([fetchCall("projects/secret.md", { context: "@texstreamdev" }), fetchCall("index.md")]))).all();
  const text = JSON.stringify(lines);
  assert.ok(!text.includes(DEV_SECRET));
  const across = lines.find((line) => line.at === 0);
  assert.equal(across.result.isError, true);
  assert.ok(words(lines.find((line) => line.at === 1).result).includes("# Eve"));
});
