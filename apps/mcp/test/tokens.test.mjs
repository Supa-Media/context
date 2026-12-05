/**
 * Counting tokens in what crosses the MCP boundary (`src/mcp/tokens.js`).
 *
 * Bytes, characters and tokens are three different numbers, and these checks
 * keep them apart: a multi-byte string is measured in bytes for the size limit
 * and in tokens for the count, and never as `.length`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { countTokens, estimateTokens, requestText, responseParts } from "../src/mcp/tokens.js";

test("ASCII is counted exactly", async () => {
  assert.deepEqual(await countTokens("hello world"), { count: 2, method: "exact" });
});

test("empty and non-string input count zero", async () => {
  assert.deepEqual(await countTokens(""), { count: 0, method: "exact" });
  assert.deepEqual(await countTokens(undefined), { count: 0, method: "exact" });
});

test("multi-byte text is tokenized, not measured by length", async () => {
  const text = "日本語のノート 🎉 ünïcödé";
  const { count, method } = await countTokens(text);
  assert.equal(method, "exact");
  assert.ok(count > 0);
  assert.notEqual(count, text.length);
});

test("over 64 KB is estimated from UTF-8 bytes, not characters", async () => {
  const text = "é".repeat(40 * 1024); // 40 Ki characters, 80 KiB
  const { count, method } = await countTokens(text);
  assert.equal(method, "estimated");
  assert.equal(count, estimateTokens(80 * 1024));
});

test("exactly at the limit is still exact", async () => {
  const { method } = await countTokens("a".repeat(64 * 1024));
  assert.equal(method, "exact");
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

test("a long run with no whitespace cannot burn minutes of CPU", async () => {
  // Uncut, this took 263 s: BPE merging is quadratic in one word's length.
  const started = performance.now();
  const { method } = await countTokens("a".repeat(64 * 1024));
  assert.equal(method, "exact");
  assert.ok(performance.now() - started < 5_000);
});

test("chunking loses no text and barely moves an ordinary count", async () => {
  const { chunksOf } = await import("../src/mcp/tokens.js");
  const { Tiktoken } = await import("js-tiktoken/lite");
  const { default: ranks } = await import("js-tiktoken/ranks/o200k_base");
  const md = "# Note\n\nSome **markdown**, ünïcode 日本語 🎉.\n  - item\n\t- two\n{\"json\": [1, 2]}\n";
  const text = md.repeat(400);
  assert.equal([...chunksOf(text)].join(""), text);
  const whole = new Tiktoken(ranks).encode(text).length;
  const { count } = await countTokens(text);
  assert.ok(Math.abs(count - whole) / whole < 0.01, `${count} vs ${whole}`);
});

test("a whitespace run cannot burn minutes of CPU either", async () => {
  // A run of spaces is one pre-tokenized word to the encoder, exactly as
  // "aaaa…" is, so it merges quadratically too. Measured before the fix:
  // 8 Ki spaces took 8.2 s, and each doubling cost about four times as much.
  const started = performance.now();
  const { method } = await countTokens(" ".repeat(64 * 1024));
  assert.equal(method, "exact");
  assert.ok(performance.now() - started < 5_000);
});

test("no chunk hands the encoder an unbounded run, of either kind", async () => {
  const { chunksOf, MAX_RUN } = await import("../src/mcp/tokens.js");
  const longest = (text, pattern) => Math.max(0, ...(text.match(pattern) ?? []).map((run) => run.length));
  for (const text of [
    " ".repeat(5000),
    `a${" ".repeat(5000)}`,
    `${" ".repeat(5000)}a`,
    "a".repeat(5000),
    "\n".repeat(5000),
    `${"\t".repeat(100)}word${" ".repeat(100)}`,
  ]) {
    const chunks = [...chunksOf(text)];
    assert.equal(chunks.join(""), text, "chunking lost text");
    for (const chunk of chunks) {
      assert.ok(longest(chunk, /\s+/g) <= MAX_RUN, `whitespace run of ${longest(chunk, /\s+/g)}`);
      assert.ok(longest(chunk, /\S+/g) <= MAX_RUN, `non-whitespace run of ${longest(chunk, /\S+/g)}`);
    }
  }
});

// The encoder is built without the map from rank to bytes that only `decode` reads (`leanTokenizer`): built by
// `js-tiktoken`'s constructor it held 66 MB of a Worker isolate's 128 MB for the isolate's life, and 16 MB without it
// (measured 2026-12-05 with `node --expose-gc`). Sabotage record (applied, run, named test observed failing, reverted):
//  1. `loadTokenizer` building `new Tiktoken(ranks)` again → "the encoder holds a fraction of the stock one's memory" fails.
//  2. `leanTokenizer` numbering each line's tokens from offset + 1 → "the lean encoder counts as the stock one does" fails.
test("the lean encoder counts as the stock one does", async () => {
  const { Tiktoken } = await import("js-tiktoken/lite");
  const { default: ranks } = await import("js-tiktoken/ranks/o200k_base");
  const { leanTokenizer } = await import("../src/mcp/tokens.js");
  const lean = leanTokenizer(Tiktoken, ranks);
  const stock = new Tiktoken(ranks);
  assert.equal(lean.rankMap.size, stock.rankMap.size);
  const samples = [
    "hello world",
    "日本語のノート 🎉 ünïcödé, Ελληνικά, עברית, हिन्दी",
    "```js\nconst x = { a: [1, 2, 3] };\n```\n",
    "- 2026-12-04T10:00:00.000Z billy (Grok · @shyoh) to workhorse [ask] [used 2%]: [topic: Ship memory] Due Friday.",
    JSON.stringify({ jsonrpc: "2.0", result: { content: [{ type: "text", text: "a\tb\nc" }] } }),
    "   spaces   and\ttabs\r\n\r\nand 1234567890 numbers 3.14159",
  ];
  for (const text of samples) assert.deepEqual(lean.encode(text), stock.encode(text), text);
  for (const [token, rank] of [...stock.rankMap].filter((_, index) => index % 997 === 0)) assert.equal(lean.rankMap.get(token), rank);
  assert.equal(lean.textMap.size, 0, "no map from rank to bytes is kept");
});

test("the encoder holds a fraction of the stock one's memory", async () => {
  // In a process of its own, so nothing else this file loaded is counted.
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const tokens = fileURLToPath(new URL("../src/mcp/tokens.js", import.meta.url));
  const script = `
    const held = () => { gc(); gc(); return process.memoryUsage().heapUsed; };
    const { countTokens } = await import(${JSON.stringify(tokens)});
    const { Tiktoken } = await import("js-tiktoken/lite");
    const { default: ranks } = await import("js-tiktoken/ranks/o200k_base");
    const before = held();
    await countTokens("load the encoder");
    const lean = held() - before;
    const stock = new Tiktoken(ranks);
    const both = held() - before;
    stock.encode("x");
    console.log(JSON.stringify({ lean, stock: both - lean }));`;
  const ran = spawnSync(process.execPath, ["--expose-gc", "--input-type=module", "-e", script], { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8" });
  assert.equal(ran.status, 0, ran.stderr);
  const { lean, stock } = JSON.parse(ran.stdout.trim().split("\n").at(-1));
  const MB = 1024 * 1024;
  assert.ok(stock > 40 * MB, `the stock encoder holds ${(stock / MB).toFixed(1)} MB`);
  assert.ok(lean < 24 * MB, `the encoder holds ${(lean / MB).toFixed(1)} MB`);
});
