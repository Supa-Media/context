/**
 * A FAILED TEXTS READ IS LOGGED, AND SAYS NOTHING NEW TO THE PERSON —
 * `communications/textsFailure.js`, `communications/textsIndex.js`,
 * `tools/texts.js`.
 *
 * Before this, every texts tool caught its error and dropped it, so "their
 * texts could not be read just now" could not be traced. Now:
 *
 *  1. **Each stage of a catch-up maps to its own reason code**: listing the
 *     log (`fetch_log`), reading an object (`read_log`), writing the index
 *     (`write_index`), asking it (`query`).
 *  2. **The log line can't leak**: a backup key, a phone number, a URL query
 *     or an address in the error's message, cause or stack is taken out.
 *  3. **The person sees the same words**, the call still counts as failed
 *     (`isError`), and the reason rides only on the result (`tools/texts.js`).
 *  4. **A line that isn't a record stays silent** (`rowsOfObject`): one bad
 *     line is not a failure.
 *
 * Fake names, numbers and credentials only.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { textsCatchUp, rowsOfObject, TEXTS_LOG, TEXTS_PENDING } from "../src/communications/textsIndex.js";
import { TEXTS_STAGE, logTextsFailure, redactFailureText } from "../src/communications/textsFailure.js";
import { TEXTS_REFUSED, toolSearchTexts, toolListTexts, toolReadTexts } from "../src/tools/texts.js";
import { DESCRIPTOR, createD1Backend } from "./searchProjection/fixtures.mjs";

const KEY = `${TEXTS_LOG}2026/10/1760000000000-+15550100100.jsonl`;

function captureErrors() {
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.map(String).join(" "));
  return { lines, restore: () => (console.error = original) };
}

/** A bucket and a database that work, until `breaks` says which call throws. */
function world(breaks) {
  const boom = (what) => {
    const error = new Error(`${what} failed for ${KEY} at https://bucket.example.test/x?X-Amz-Signature=abc123 for +1 (555) 010-0100`);
    error.cause = Object.assign(new Error("socket closed for ada@example.test"), { code: "ECONNRESET" });
    error.status = 503;
    return error;
  };
  const store = {
    workspaceId: "ws_fake_1",
    async list({ prefix }) {
      if (breaks === "list") throw boom("list");
      return prefix === TEXTS_PENDING ? { objects: [] } : { objects: [{ key: KEY }], truncated: false };
    },
    async get() {
      if (breaks === "get") throw boom("get");
      return { body: '{"v":1,"kind":"chat","id":"chat-ada","members":[]}\n' };
    },
    async delete() {},
  };
  let runs = 0;
  const client = {
    async runAll() {
      runs += 1;
      if (breaks === "runAll" && runs > 1) throw boom("runAll");
      if (breaks === "ensure") throw boom("ensure");
    },
    async query() {
      if (breaks === "query") throw boom("query");
      return [];
    },
  };
  return { store, client };
}

test("each stage of a catch-up carries its own reason code", async () => {
  const cases = [
    ["ensure", TEXTS_STAGE.writeIndex],
    ["list", TEXTS_STAGE.fetchLog],
    ["get", TEXTS_STAGE.readLog],
    ["runAll", TEXTS_STAGE.writeIndex],
    ["query", TEXTS_STAGE.query],
  ];
  for (const [breaks, reason] of cases) {
    const { store, client } = world(breaks);
    const error = await textsCatchUp(store, client).then(() => null, (thrown) => thrown);
    assert.ok(error, `${breaks} throws`);
    const captured = captureErrors();
    try {
      assert.equal(logTextsFailure(store, { tool: "search_texts", fallback: "query", error }), reason, breaks);
    } finally {
      captured.restore();
    }
    const line = JSON.parse(captured.lines[0]);
    assert.equal(line.event, "texts_failed");
    assert.equal(line.tool, "search_texts");
    assert.equal(line.stage, reason);
    assert.equal(line.workspace, "ws_fake_1");
    assert.equal(line.error.status, 503);
    assert.equal(line.error.cause.code, "ECONNRESET");
    assert.match(line.error.stack, /textsFailure\.test\.mjs/, "the stack's frames survive");
  }
});

test("a key, a phone number, a URL query or an address never reaches the log line", async () => {
  const { store, client } = world("get");
  const error = await textsCatchUp(store, client).catch((thrown) => thrown);
  error.cause.stack = `Error: cause at ${KEY}`;
  const captured = captureErrors();
  try {
    logTextsFailure(store, { tool: "search_texts", fallback: "query", error });
  } finally {
    captured.restore();
  }
  const line = captured.lines.join("\n");
  assert.match(line, /get failed for \[key\]/);
  assert.doesNotMatch(line, /\.context\/|1760000000000|5550100|555\) 010|010-0100|X-Amz-Signature|abc123|ada@/);
  assert.equal(redactFailureText("call +44 7700 900123 or 07700900123"), "call [number] or [number]");
  assert.equal(redactFailureText("at open (apps/mcp/src/tools/texts.js:71:5)"), "at open (apps/mcp/src/tools/texts.js:71:5)");
});

test("the person sees the same words, and the call still counts as failed", async () => {
  assert.equal(TEXTS_REFUSED.unavailable, "Their texts could not be read just now.");
  // No database descriptor: the no_index refusal, worded as before, with its reason.
  const plain = await toolSearchTexts({ texts: { reader: "Claude" }, workspaceId: "ws_fake_1" }, { query: "flight" });
  assert.equal(plain.isError, true);
  assert.equal(plain.content[0].text, TEXTS_REFUSED.no_index);
  assert.equal(plain.reason, TEXTS_STAGE.noIndex);
  // Not allowed: unchanged, and no reason.
  const refused = await toolSearchTexts({ workspaceId: "ws_fake_1" }, { query: "flight" });
  assert.deepEqual(refused, { content: [{ type: "text", text: TEXTS_REFUSED.not_allowed }], isError: true });
});

test("a database that fails answers the same words, still failed, with its stage as reason", async () => {
  const d1 = createD1Backend();
  const restore = d1.install();
  d1.state.fail = 503;
  const store = {
    texts: { reader: "Claude" },
    workspaceId: "ws_fake_1",
    searchIndex: { ...DESCRIPTOR, state: "ready" },
    async list() {
      return { objects: [] };
    },
    async get() {
      return null;
    },
    async delete() {},
  };
  const captured = captureErrors();
  try {
    for (const [tool, args] of [
      [toolSearchTexts, { query: "flight" }],
      [toolListTexts, {}],
      [toolReadTexts, { chat: "chat-ada" }],
    ]) {
      const answer = await tool(store, args);
      assert.deepEqual(answer, { content: [{ type: "text", text: TEXTS_REFUSED.unavailable }], isError: true, reason: TEXTS_STAGE.writeIndex });
    }
  } finally {
    captured.restore();
    restore();
    d1.close();
  }
  const lines = captured.lines.map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((line) => [line.tool, line.stage]), [
    ["search_texts", "write_index"],
    ["list_texts", "write_index"],
    ["read_texts", "write_index"],
  ]);
  assert.equal(lines[0].error.name, "D1Error");
});

test("a line that is not a record stays silent", () => {
  const captured = captureErrors();
  try {
    assert.deepEqual(rowsOfObject(KEY, "not json\n"), []);
  } finally {
    captured.restore();
  }
  assert.equal(captured.lines.length, 0);
});
