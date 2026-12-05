/**
 * Counting tokens in what crosses the MCP boundary (`src/mcp/tokens.js`).
 *
 * Bytes, characters and tokens are three different numbers, and these checks
 * keep them apart: a multi-byte string is measured in UTF-8 bytes, never as
 * `.length`. The count is an estimate and says so, and counting holds no
 * tokenizer in memory (2026-12-05: one kept about 68 MB per isolate).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { countTokens, estimateTokens, requestText, responseParts } from "../src/mcp/tokens.js";

test("text is estimated at 4 UTF-8 bytes per token, and labelled so", async () => {
  assert.deepEqual(await countTokens("hello world"), { count: 3, method: "estimated" });
});

test("empty and non-string input count zero", async () => {
  assert.deepEqual(await countTokens(""), { count: 0, method: "estimated" });
  assert.deepEqual(await countTokens(undefined), { count: 0, method: "estimated" });
});

test("multi-byte text is measured in bytes, not characters", async () => {
  const text = "é".repeat(40 * 1024); // 40 Ki characters, 80 KiB
  assert.deepEqual(await countTokens(text), { count: estimateTokens(80 * 1024), method: "estimated" });
});

test("counting keeps no tokenizer in the isolate's memory", async () => {
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc");
  gc(); gc();
  const before = process.memoryUsage().heapUsed;
  await countTokens("# A note\n\nSome ordinary words to count.");
  await countTokens("x".repeat(200 * 1024));
  gc(); gc();
  const keptMb = (process.memoryUsage().heapUsed - before) / 1048576;
  assert.ok(keptMb < 2, `counting kept ${keptMb.toFixed(1)} MB of heap`);
});

test("the request is the tool name and arguments", () => {
  assert.equal(
    requestText({ name: "read_note", arguments: { path: "a.md" } }),
    '{"name":"read_note","arguments":{"path":"a.md"}}',
  );
  assert.equal(requestText(undefined), '{"name":"","arguments":{}}');
});

test("the response is text and structured content; images are counted, not read", () => {
  const parts = responseParts({
    content: [
      { type: "text", text: "one" },
      { type: "image", data: "iVBORw0KGgo".repeat(1000), mimeType: "image/png" },
      { type: "resource", resource: { uri: "x", text: "two" } },
    ],
    structuredContent: { ok: true },
  });
  assert.equal(parts.text, 'one\ntwo\n{"ok":true}');
  assert.equal(parts.images, 1);
});

test("a thrown dispatch (null result) has nothing to read", () => {
  assert.deepEqual(responseParts(null), { text: "", images: 0 });
});
