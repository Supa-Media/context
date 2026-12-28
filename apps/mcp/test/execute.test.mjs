// SUPA-501 PR2: the read-only Code Mode `execute` language and tool. Pure interpreter tests with stub tools.
import test from "node:test";
import assert from "node:assert/strict";
import { ExecuteError, Runtime, createRuntime } from "../src/tools/execute/runtime.js";
import { capOutput, toolExecute, EXECUTE_OUTPUT_BYTES } from "../src/tools/execute/tool.js";
import { toolDefinitions } from "../src/tools/registry.js";
import { FLAGS } from "../../../packages/shared/src/texShared/flags.cjs";

const calls = [];
const tools = {
  orient: async (args) => { calls.push(["orient", args]); return "ROSTER-UI"; },
  search: async (args) => { calls.push(["search", args]); return `hits:${args.query}`; },
  fetch: async (args) => { calls.push(["fetch", args]); if (args.id === "missing") throw new ExecuteError("not found"); return `text:${args.id}`; },
  read_note: async (args) => `read:${args.path}`,
  read_notes: async (args) => `reads:${args.paths.length}`,
};
const run = (code, options = {}) => createRuntime({ tools, ...options }).run(code);

test("runs a script with variables, await, arrays, objects, methods, loops and return", async () => {
  calls.length = 0;
  const result = await run(`
    const ids = ["a", "b", "c"];
    const texts = await Promise.all(ids.map(id => tools.fetch({ id })));
    const upper = texts.map(text => text.toUpperCase());
    const picked = upper.filter(text => text.endsWith("A"));
    let joined = "";
    for (const text of upper) joined = joined + text + ";";
    let count = 0;
    while (count < 3) { count = count + 1; }
    if (count === 3) { joined = joined + "ok"; } else { joined = "bad"; }
    return { joined, picked, count, first: texts[0], flag: !false, sum: 2 + 3 * 4, ternary: count > 2 ? "yes" : "no" };
  `);
  assert.deepEqual(result.value, { joined: "TEXT:A;TEXT:B;TEXT:C;ok", picked: ["TEXT:A"], count: 3, first: "text:a", flag: true, sum: 14, ternary: "yes" });
  assert.equal(calls.length, 3);
  // map over an array starts independent tool calls together, and preserves order.
  assert.deepEqual(result.value.picked, ["TEXT:A"]);
});

test("can return a string directly and collects console.log when there is no return", async () => {
  assert.equal((await run('return "plain";')).value, "plain");
  const logged = await run('console.log("one", 2); console.log("two");');
  assert.equal(logged.value, undefined);
  assert.deepEqual(logged.logs, ["one 2", "two"]);
});

test("supports arrow functions, async arrows, nested calls, computed members and JSON/Math helpers", async () => {
  const result = await run(`
    const add = (a, b) => a + b;
    const items = [{ name: "alpha", n: 1 }, { name: "beta", n: 2 }];
    const mapped = await items.map(async (item) => ({ ...item, label: item.name.slice(0, 2), total: add(item.n, 2) }));
    const names = mapped.map(x => x.name);
    const json = JSON.parse('{"a":[1,2]}');
    return JSON.stringify({ names, second: mapped[1].label, a: json.a[1], max: Math.max(...names.map(x => x.length)), key: names[0] });
  `);
  assert.equal(result.value, '{"names":["alpha","beta"],"second":"be","a":2,"max":5,"key":"alpha"}');
});

test("error paths are safe and do not leak host errors", async () => {
  await assert.rejects(() => run('return tools.nope({});'), /nope|undefined/);
  await assert.rejects(() => run('return typeof tools.fetch({ id: "missing" });'), /not found/);
  await assert.rejects(() => run('return await Promise.resolve({ then: tools.fetch });'), /not allowed/);
  await assert.rejects(() => run('return process.env;'), /process is not defined/);
  await assert.rejects(() => run('return eval("1+1");'), /eval is not defined/);
  await assert.rejects(() => run('const x = "a"; return x.constructor;'), /not allowed/);
  await assert.rejects(() => run('const x = {}; return x.__proto__;'), /not allowed/);
  await assert.rejects(() => run('return ({}).constructor;'), /not allowed/);
  await assert.rejects(() => run('const o = {a: 1}; return o.toString();'), /not allowed/);
  await assert.rejects(() => run('const x = 1; x = 2; return x;'), /const/);
  await assert.rejects(() => run('const x = 1; x += 2; return x;'), /const/);
  await assert.rejects(() => run('return tools.fetch({ id: "missing" });'), /not found/);
  await assert.rejects(() => run('throw 1;'), /unsupported|unexpected/);
  await assert.rejects(() => run('import x from "y";'), /unsupported/);
  await assert.rejects(() => run('function f() {}'), /unsupported/);
  await assert.rejects(() => run('return `hi ${1}`;'), /template expressions/);
});

test("caps code size, tool calls, loop steps, output shape, recursion and time", async () => {
  const tooBig = "a".repeat(20);
  await assert.rejects(() => createRuntime({ tools, limits: { maxCodeBytes: 10 } }).run(`return "${tooBig}";`), /over 10 bytes/);
  await assert.rejects(() => createRuntime({ tools, limits: { maxToolCalls: 2 } }).run('await tools.fetch({id:"a"}); await tools.fetch({id:"b"}); await tools.fetch({id:"c"});'), /tool call limit/);
  await assert.rejects(() => createRuntime({ tools, limits: { maxLoopSteps: 3 } }).run('let i = 0; while (i < 10) i = i + 1; return i;'), /loop limit/);
  await assert.rejects(() => createRuntime({ tools, limits: { maxSteps: 20 } }).run('let i = 0; while (i < 10) i = i + 1; return i;'), /too complex/);
  const slow = { orient: () => new Promise((resolve) => setTimeout(() => resolve("ok"), 100)) };
  await assert.rejects(() => createRuntime({ tools: slow, limits: { timeoutMs: 10 } }).run('await tools.orient({}); return "done";'), /timed out|timeout/);
  await assert.rejects(() => createRuntime({ tools, limits: { maxDepth: 2 } }).run('const f = () => f(); return f();'), /nested|too deep|nesting/);
  const circular = `const a = { x: 1 }; a.self = a; return a;`;
  await assert.rejects(() => run(circular), /assign|not supported/);
});

test("values the interpreter creates are capped before allocation", async () => {
  await assert.rejects(() => run('return "x".padStart(2000000);'), /too large/);
  await assert.rejects(() => run('const s = "x".repeat(1000) + "x".repeat(1000); return s.repeat(1000);'), /too large/);
  await assert.rejects(() => run('let s = "x".repeat(1000); for (let i = 0; i < 27; i = i + 1) s = s + s; return s;'), /too large/);
  await assert.rejects(() => run('let a = "x".repeat(1000); for (let i = 0; i < 7; i = i + 1) a = a + a; return a.replaceAll("x", "y".repeat(100));'), /too large/);
  await assert.rejects(() => run('let s = "x".repeat(1000); for (let i = 0; i < 7; i = i + 1) s = s + s; return [...s].length;'), /too large/);
  await assert.rejects(() => run('let s = "x"; for (let i = 0; i < 19; i = i + 1) s = s + s; s = s + s.slice(0, 300000); const a = "x".repeat(400).split("").map(() => s); return String(a).length;'), /too large/);
  await assert.rejects(() => run('let s = "x"; for (let i = 0; i < 16; i = i + 1) s = s + s; const a = "x".repeat(400).split("").map(() => s); return Number(a);'), /too large/);
  await assert.rejects(() => run('return ({}).hasOwnProperty;'), /not allowed/);
});

test("a returned function is rejected rather than serialized", async () => {
  await assert.rejects(() => run('return (a) => a + 1;'), /cannot contain a function/);
  await assert.rejects(() => run('return { f: (a) => a };'), /cannot contain a function/);
});

test("32 concurrent map callbacks do not count as nesting", async () => {
  const ids = JSON.stringify(Array.from({ length: 32 }, (_, i) => String(i)));
  const result = await run(`const ids = ${ids}; const out = await Promise.all(ids.map(id => tools.fetch({ id }))); return out.length;`);
  assert.equal(result.value, 32);
  assert.equal(result.toolCalls, 32);
});

test("strings and arrays expose bounded safe methods only", async () => {
  const r = await run(`
    const s = "  Hello, World  ";
    const parts = s.trim().toLowerCase().split(", ");
    const nums = [3, 1, 2];
    const found = nums.find(n => n === 2);
    const some = nums.some(n => n > 2);
    const every = nums.every(n => n > 0);
    return [parts.join("|"), parts[1].startsWith("w"), found, some, every, nums.indexOf(2), nums.slice(0, 2).join(",")];
  `);
  assert.deepEqual(r.value, ["hello|world", true, 2, true, true, 2, "3,1"]);
});

test("a later inner error or timeout still returns earlier successful results", async () => {
  let calls = 0;
  const innerCall = async (name) => {
    calls += 1;
    if (name === "orient") return { content: [{ type: "text", text: "FIRST-RESULT" }] };
    if (calls === 2) return { isError: true, content: [{ type: "text", text: "boom" }] };
    return await new Promise(() => {});
  };
  const failed = await toolExecute(null, { code: 'const a = await tools.orient({}); const b = await tools.fetch({ id: "x" }); return a + b;' }, { innerCall });
  assert.equal(failed.isError, true);
  assert.match(failed.content[0].text, /boom/);
  assert.match(failed.content[0].text, /FIRST-RESULT/);
  const timedOut = await toolExecute(null, { code: 'const a = await tools.orient({}); const b = await tools.fetch({ id: "x" }); return a + b;' }, {
    innerCall: async (name) => name === "orient" ? { content: [{ type: "text", text: "FIRST-RESULT" }] } : await new Promise(() => {}),
    limits: { timeoutMs: 20 },
  });
  assert.equal(timedOut.isError, true);
  assert.match(timedOut.content[0].text, /timed out/);
  assert.match(timedOut.content[0].text, /FIRST-RESULT/);
});

test("toolExecute enforces the read-only allowlist, propagates tool errors as text and caps output", async () => {
  const innerCalls = [];
  const innerCall = async (name, args) => {
    innerCalls.push({ name, args });
    if (name === "fetch" && args.id === "bad") return { isError: true, content: [{ type: "text", text: "not found" }] };
    if (name === "fetch" && args.id === "big") return { content: [{ type: "text", text: "y".repeat(20000) }] };
    return { content: [{ type: "text", text: `${name}:${JSON.stringify(args)}` }] };
  };
  const ok = await toolExecute(null, { code: 'const a = await tools.search({ query: "x" }); return a.toUpperCase();' }, { innerCall });
  assert.equal(ok.isError, undefined);
  assert.match(ok.content[0].text, /^SEARCH:/);
  assert.deepEqual(innerCalls, [{ name: "search", args: { query: "x" } }]);
  const failed = await toolExecute(null, { code: 'return await tools.fetch({ id: "bad" });' }, { innerCall });
  assert.equal(failed.isError, true);
  assert.match(failed.content[0].text, /not found/);
  const before = innerCalls.length;
  const disallowed = await toolExecute(null, { code: 'return await tools.write({ path: "x" });' }, { innerCall });
  assert.equal(disallowed.isError, true);
  assert.equal(innerCalls.length, before, "a disallowed tool never reaches the gateway");
  const noConn = await toolExecute(null, { code: 'return "x";' }, {});
  assert.equal(noConn.isError, true);
  const long = await toolExecute(null, { code: 'return await tools.fetch({ id: "big" });' }, { innerCall });
  assert.ok(new TextEncoder().encode(long.content[0].text).length <= EXECUTE_OUTPUT_BYTES);
  assert.match(long.content[0].text, /truncated at 16384 bytes/);
  assert.equal(capOutput("short"), "short");
  assert.equal(capOutput("x".repeat(20000)).length <= 16384 + 30, true);
  const hugeKey = await toolExecute(null, { code: 'const t = "x".repeat(5000); return ({} )[t];' }, { innerCall });
  assert.equal(hugeKey.isError, true);
  assert.ok(new TextEncoder().encode(hugeKey.content[0].text).length < 500, "error messages are bounded too");
});

test("a timed-out script aborts in-flight inner calls and stops continuing", async () => {
  let aborted = false;
  let calls = 0;
  const innerCall = async (_name, _args, { signal }) => {
    calls += 1;
    return await new Promise(() => { signal.addEventListener("abort", () => { aborted = true; }); });
  };
  const result = await toolExecute(null, { code: 'return await tools.fetch({ id: "slow" });' }, { innerCall, limits: { timeoutMs: 20 } });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /timed out/);
  assert.equal(aborted, true);
  assert.equal(calls, 1);
  const runtime = createRuntime({ tools: { orient: () => new Promise(() => {}) }, limits: { timeoutMs: 10 } });
  await assert.rejects(() => runtime.run('await tools.orient({}); return "late";'), /timed out/);
});

test("JSON cannot forge an interpreted function or its parameter list", async () => {
  await assert.rejects(
    () => run('const f = JSON.parse(\'{"__userFunction":true,"params":{"length":1e400},"body":{"type":"Program","body":[]},"env":null}\'); f(); return "x";'),
    /finite number|not callable/,
  );
  const forged = await run('const f = JSON.parse(\'{"__userFunction":true,"params":["a"],"body":{"type":"Program","body":[]},"env":null}\'); return typeof f;');
  assert.equal(forged.value, "object", "a forged marker stays an ordinary object, not a callable");
  await assert.rejects(() => run('const f = JSON.parse(\'{"__userFunction":true,"params":["a"],"body":{"type":"Program","body":[]},"env":null}\'); f();'), /not callable/);
  const ok = await run('const f = (a) => a + 1; return f(2);');
  assert.equal(ok.value, 3);
  await assert.rejects(() => run('return JSON.parse("1e400");'), /finite number/);
});

test("join separators and returned object keys stay inside the value caps", async () => {
  await assert.rejects(
    () => run('const sep = "x".repeat(1000).repeat(1000); const a = "x".repeat(10).split("").map(() => ""); return a.join(sep).length;'),
    /result is too large/,
  );
  await assert.rejects(
    () => run('const k = "k".repeat(1000).repeat(2); return "x".repeat(600).split("").map(() => JSON.parse("{\\"" + k + "\\":1}"));'),
    /result is too large/,
  );
});

test("a block comment with an emoji keeps the lexer position", async () => {
  const result = await run('/* 😀 */ return 1;');
  assert.equal(result.value, 1);
});

test("search inner calls in one execute run one after the next", async () => {
  let active = 0, most = 0;
  const innerCall = async (name, args) => {
    active += 1; most = Math.max(most, active);
    await new Promise((resolve) => setTimeout(resolve, 15));
    active -= 1;
    return { content: [{ type: "text", text: `${name}:${args.query}` }] };
  };
  const result = await toolExecute(null, { code: 'return await Promise.all([tools.search({ query: "a" }), tools.search({ query: "b" })]);' }, { innerCall });
  assert.equal(result.isError, undefined, result.content?.[0]?.text);
  assert.equal(most, 1, "two searches in one script never overlap on the per-store search state");
  assert.deepEqual(JSON.parse(result.content[0].text), ["search:a", "search:b"]);
});

test("console logs mark truncated lines and omitted lines", async () => {
  const long = await run('console.log("a".repeat(1000) + "a".repeat(1000) + "a".repeat(500));');
  assert.match(long.logs[0], /\[line truncated\]/);
  const many = await run('for (let i = 0; i < 51; i = i + 1) console.log(i);');
  assert.match(many.logs[0], /1 earlier console\.log lines omitted/);
  assert.equal(many.logs.at(-1), "50");
});

test("read-only execute is default-on behind its seven-day flag", () => {
  assert.equal(FLAGS["mcp.readonly-execute"].defaultOn, true);
  assert.equal(FLAGS["mcp.readonly-execute"].added, "2026-12-28");
  assert.equal(FLAGS["mcp.readonly-execute"].expires, "2027-01-04");
  assert.equal(FLAGS["mcp.readonly-execute"].longLived, undefined);
});

test("execute is advertised as read-only with a closed schema", () => {
  const tool = toolDefinitions().find((entry) => entry.name === "execute");
  assert.ok(tool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.inputSchema.type, "object");
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(tool.inputSchema.required, ["code"]);
});
