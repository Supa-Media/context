/** The speed check fails on each slow pattern, passes the quick way to write it, and never lets a limit rise. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { format, judge, lowered, run } from "./check-app-speed.mjs";
import { launchCode, startsWith } from "./lib/launch-code.mjs";
import { findSlow } from "./lib/speed-patterns.mjs";

const kinds = (text) => findSlow(text, "a.tsx").map((each) => each.kind);
const inside = (body) => `async function go() {\n${body}\n}`;

test("a call waited for once per item in a loop", () => {
  assert.deepEqual(kinds(inside("for (const id of ids) {\n  const note = await read(id);\n  out.push(note);\n}")), ["serial"]);
  assert.deepEqual(kinds(inside("for (const id of ids) await send(id);")), ["serial"]);
  assert.deepEqual(kinds(inside("for (const id of ids) {\n  if (id) {\n    try { await send(id); } catch {}\n  }\n}")), ["serial"]);
});

test("loops that are not that", () => {
  for (const body of [
    "await Promise.all(ids.map((id) => read(id)));",
    "for (const id of ids) calls.push(read(id));",
    "for (const id of ids) later(async () => { await read(id); });",
    "for await (const row of rows) await keep(row);",
    "for (const wait of WAITS) {\n  await sleep(wait);\n}",
    "for (let page = 0; more; page += 1) more = (await read(page)).more;",
    "for (const id of ids) await ready;",
  ]) assert.deepEqual(kinds(inside(body)), [], body);
});

test("only a whole name says a loop is over waits or tries", () => {
  for (const name of ["wait", "waitMs", "delay", "delayMs", "attempt", "ms", "after"]) assert.deepEqual(kinds(inside(`for (const ${name} of all) await go(${name});`)), [], name);
  for (const name of ["msg", "waiter", "attemptId", "afterRow", "tryout"]) assert.deepEqual(kinds(inside(`for (const ${name} of all) await go(${name});`)), ["serial"], name);
});

test("a few at a time passes, one item at a time doesn't", () => {
  assert.deepEqual(kinds(inside("for (const part of chunks) await Promise.all(part.map(read));")), []);
  assert.deepEqual(kinds(inside("for (const part of chunks) {\n  out.push(...(await Promise.allSettled(part.map((id) => read(id)))));\n}")), []);
  for (const body of [
    "for (const id of ids) await Promise.all([read(id), count(id)]);",
    "for (const id of ids) await Promise.all(others.map((other) => join(id, other)));",
    "for (const part of chunks) {\n  await Promise.all(part.map(read));\n  await save(part);\n}",
  ]) assert.deepEqual(kinds(inside(body)), ["serial"], body);
});

test("two reads in a row where the second doesn't need the first", () => {
  assert.deepEqual(kinds(inside("const note = await readNote(path);\nconst people = await listPeople(space);")), ["waterfall"]);
  assert.deepEqual(kinds(inside("const note = await readNote(path);\nconst owner = await readPerson(note.owner);")), []);
  assert.deepEqual(kinds(inside("const { owner } = await readNote(path);\nconst who = await readPerson(owner);")), []);
  assert.deepEqual(kinds(inside("const [note, people] = await Promise.all([readNote(path), listPeople(space)]);")), []);
  // Two writes may need their order.
  assert.deepEqual(kinds(inside("const a = await saveNote(path);\nconst b = await tellPeople(space);")), []);
});

test("content emptied before the new content is here", () => {
  const effect = (body, deps = "[path]") => `function View() {\n  useEffect(() => {\n${body}\n  }, ${deps});\n}`;
  assert.deepEqual(kinds(effect("setNote(null);\nread(path).then(setNote);")), ["blank"]);
  assert.deepEqual(kinds(effect("setRows([]);\nvoid (async () => setRows(await read(path)))();")), ["blank"]);
  assert.deepEqual(kinds(effect("read(path).then(setNote);")), []);
  assert.deepEqual(kinds(effect("setNote(null);\nread(path).then(setNote);", "[]")), [], "the first draw has nothing to empty");
  assert.deepEqual(kinds(effect("setError(null);\nread(path).then(setNote);")), [], "an old error is not content");
  assert.deepEqual(kinds(effect("setNote(null);")), [], "nothing is asked for");
});

test("an empty page while something isn't known yet", () => {
  const view = (body) => `function View2() {\n${body}\nreturn <Page />;\n}`;
  assert.deepEqual(kinds(view('if (flag === undefined && open) return <View testID="waiting" />;')), ["empty"]);
  assert.deepEqual(kinds(view("if (note === null) {\n  return <View style={{ flex: 1 }} />;\n}")), ["empty"]);
  assert.deepEqual(kinds(view("if (src === undefined) return <View style={box} />;")), [], "a box keeps the space");
  assert.deepEqual(kinds(view("if (flag === undefined) return <LastPage />;")), []);
  assert.deepEqual(kinds(view("if (closed) return <View />;")), [], "closed is known");
});

test("a context given a new value on every draw", () => {
  assert.deepEqual(kinds("const A = () => <Row.Provider value={{ a, b }}>{c}</Row.Provider>;"), ["provider"]);
  assert.deepEqual(kinds("const A = () => <RowProvider value={[a, b]} />;"), ["provider"]);
  assert.deepEqual(kinds("const A = () => <Row.Provider value={held}>{c}</Row.Provider>;"), []);
  assert.deepEqual(kinds("const A = () => <Row style={{ a }} />;"), []);
});

test("a formatter built on every call", () => {
  assert.deepEqual(kinds('const f = (d) => new Intl.DateTimeFormat("en-US").format(d);'), ["formatter"]);
  assert.deepEqual(kinds('const f = (d) => d.toLocaleDateString("en-US", { month: "short" });'), ["formatter"]);
  assert.deepEqual(kinds('const DAY = new Intl.DateTimeFormat("en-US");\nconst f = (d) => DAY.format(d);'), []);
});

test("one that has to stay needs a reason; a comment or a string is not code", () => {
  const loop = "for (const step of steps) await take(step);";
  assert.deepEqual(kinds(inside(`// speed: in order, each step reads the last\n${loop}`)), []);
  assert.deepEqual(kinds(inside(`// speed: ok\n${loop}`)), ["serial"]);
  assert.deepEqual(kinds(inside(`// ${loop}\nconst words = ${JSON.stringify(loop)}; await say(words);`)), []);
});

test("a reason covers its own loop and no other", () => {
  const loop = "for (const step of steps) await take(step);";
  const why = "// speed: in order, each step reads the last";
  assert.deepEqual(kinds(inside(`${loop} ${why}`)), []);
  assert.deepEqual(findSlow(inside(`${loop} ${why}\n${loop}`)), [{ kind: "serial", line: 3 }], "the next line needs its own");
  assert.deepEqual(kinds(inside(`${why}\n// and the last one closes the file\n${loop}`)), [], "a reason may take two lines");
  assert.deepEqual(kinds(inside(`${why}\n\n${loop}`)), ["serial"], "it sits right above");
});

test("what a file loads as it starts", () => {
  assert.deepEqual(startsWith('import a from "a";\nimport "b";\nexport { c } from "./c";\nconst d = require("d");'), ["a", "./c", "b", "d"]);
  assert.deepEqual(startsWith('import type { A } from "a";\nimport { type B } from "b";\nconst c = () => import("c");\n// require("d")'), []);
  assert.deepEqual(startsWith('const View = process.env.EXPO_PUBLIC_CODE_SPLIT === "1" ? lazyView(() => import("./V")) : require("./V").V;'), []);
});

const limits = { launch: { limit: 100, libraries: ["react", "gone"] }, patterns: { "a.ts": { serial: 2 }, "b.ts": { blank: 1 } } };
const launch = { size: 100, libraries: ["react"] };
const serial = (n) => Array.from({ length: n }, (_, i) => ({ kind: "serial", line: i + 1 }));

test("over a limit fails, at it passes, and a file not listed may hold none", () => {
  assert.deepEqual(judge({ found: { "a.ts": serial(2) }, launch, limits }), { over: [], lower: true });
  assert.match(judge({ found: { "a.ts": serial(3) }, launch, limits }).over[0], /^a\.ts: serial 3, 2 allowed \(line 1, 2, 3\)/);
  assert.match(judge({ found: { "new.ts": serial(1) }, launch, limits }).over[0], /^new\.ts: serial 1, 0 allowed/);
  assert.match(judge({ found: {}, launch: { size: 101, libraries: ["react"] }, limits }).over[0], /1 over the limit of 100/);
  assert.match(judge({ found: {}, launch: { size: 1, libraries: ["react", "heavy"] }, limits }).over[0], /heavy now loads before the first screen/);
});

test("an update only brings limits down", () => {
  const next = lowered({ found: { "a.ts": serial(1), "new.ts": serial(4) }, launch: { size: 5, libraries: ["react", "heavy"] }, limits });
  assert.deepEqual(next, { launch: { limit: 100, libraries: ["react"] }, patterns: { "a.ts": { serial: 1 } } });
  assert.deepEqual(JSON.parse(format(next)), next);
});

test("a whole small app: lazy code stays out of launch, and a slow file is refused", () => {
  const root = mkdtempSync(join(tmpdir(), "app-speed-"));
  const put = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  try {
    put("packages/kit/package.json", '{"name":"@context/kit","main":"src/index.ts"}');
    put("packages/kit/src/index.ts", "export const kit = 1;\n");
    put("apps/mobile/app/index.tsx", 'import { Home } from "../features/Home";\nexport default Home;\n');
    put("apps/mobile/features/Home.tsx", 'import { kit } from "@context/kit";\nimport React from "react";\nexport const Home = () => kit;\nexport const later = () => import("./Big");\n');
    put("apps/mobile/features/Home.web.tsx", readFileSync(join(root, "apps/mobile/features/Home.tsx"), "utf8"));
    put("apps/mobile/features/Big.tsx", 'import big from "big";\nexport default big;\n');
    const start = launchCode(root);
    assert.deepEqual([...start.files.keys()].sort(), ["apps/mobile/app/index.tsx", "apps/mobile/features/Home.web.tsx", "packages/kit/src/index.ts"]);
    assert.deepEqual(start.libraries, ["react"]);
    put("scripts/app-speed-limits.json", format({ launch: { limit: start.size, libraries: ["react"] }, patterns: {} }));
    assert.equal(run(root).ok, true);
    put("apps/mcp/src/slow.js", inside("for (const id of ids) await read(id);"));
    assert.match(run(root).words, /apps\/mcp\/src\/slow\.js: serial 1, 0 allowed/);
    assert.equal(run(root, true).ok, false, "an update does not take a new one in");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
