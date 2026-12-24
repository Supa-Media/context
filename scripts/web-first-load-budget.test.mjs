import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import { firstLoadScripts, judge, measure, FIRST_LOAD_BUDGET } from "./web-first-load-budget.mjs";

const HTML = `<!DOCTYPE html><html><head>
<link rel="preload" href="/_expo/static/js/web/__common-a.js" as="script">
<link rel="stylesheet" href="/x.css">
<link rel="modulepreload" href="/_expo/static/js/web/mod-b.js">
<script src="https://cdn.example/analytics.js"></script>
</head><body>
<script src="/_expo/static/js/web/__expo-metro-runtime-c.js" defer></script>
<script src='/_expo/static/js/web/__common-a.js' defer></script>
<script src=/_expo/static/js/web/entry-d.js?v=1 defer></script>
<script>inline()</script>
</body></html>`;

function exportDir(files, html = HTML) {
  const dir = mkdtempSync(join(tmpdir(), "budget-"));
  mkdirSync(join(dir, "_expo/static/js/web"), { recursive: true });
  writeFileSync(join(dir, "index.html"), html);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, "_expo/static/js/web", name), body);
  return dir;
}

test("first-load scripts: src tags and script preloads, once each, same-origin only", () => {
  assert.deepEqual(firstLoadScripts(HTML), [
    "/_expo/static/js/web/__expo-metro-runtime-c.js",
    "/_expo/static/js/web/__common-a.js",
    "/_expo/static/js/web/entry-d.js",
    "/_expo/static/js/web/mod-b.js",
  ]);
});

test("measures gzip of every first-load file and ignores lazy chunks", () => {
  const body = "x".repeat(5000);
  const dir = exportDir({
    "__expo-metro-runtime-c.js": body, "__common-a.js": body, "entry-d.js": body, "mod-b.js": body,
    "workspaceViews-z.js": "y".repeat(100000),
  });
  const result = measure(dir);
  assert.equal(result.files.length, 4);
  assert.equal(result.gzip, 4 * gzipSync(body, { level: 9 }).length);
  assert.equal(result.raw, 20000);
  assert.equal(result.starts, false);
});

test("fails a first load that never starts the app, however small", () => {
  const stopped = measure(exportDir({ "__expo-metro-runtime-c.js": "a", "__common-a.js": "b", "entry-d.js": "__d(function(){},0,[]);", "mod-b.js": "d" }));
  assert.equal(stopped.starts, false);
  const verdict = judge(stopped);
  assert.equal(verdict.ok, false);
  assert.match(verdict.report, /Never starts/);
  const started = measure(exportDir({ "__expo-metro-runtime-c.js": "a", "__common-a.js": "b", "entry-d.js": "__d(function(){},0,[]);\n__r(514);\n__r(0);", "mod-b.js": "d" }));
  assert.equal(started.starts, true);
  assert.equal(judge(started).ok, true);
  // A property or a longer name is not a run statement.
  assert.equal(measure(exportDir({ "__expo-metro-runtime-c.js": "x.__r(1)", "__common-a.js": "my__r(2)", "entry-d.js": "c", "mod-b.js": "d" })).starts, false);
});

test("passes at the budget, fails one byte over", () => {
  const files = [{ path: "/e.js", raw: 10, gzip: 100 }];
  assert.equal(judge({ files, raw: 10, gzip: 100 }, 100).ok, true);
  const over = judge({ files, raw: 10, gzip: 101 }, 100);
  assert.equal(over.ok, false);
  assert.match(over.report, /1 over the 100 budget/);
});

test("refuses an export that loads nothing, or a path outside it", () => {
  assert.throws(() => measure(exportDir({}, "<html></html>")), /loads no scripts/);
  assert.throws(() => measure(exportDir({}, `<script src="/../../etc/passwd"></script>`)), /outside the export/);
});

test("the CLI exits 1 over budget and 0 within it", () => {
  const dir = exportDir({ "__expo-metro-runtime-c.js": "a", "__common-a.js": "b", "entry-d.js": "__r(0);", "mod-b.js": "d" });
  const script = new URL("./web-first-load-budget.mjs", import.meta.url).pathname;
  assert.equal(spawnSync(process.execPath, [script, dir]).status, 0);
  assert.equal(spawnSync(process.execPath, [script, dir, "10"]).status, 1);
  assert.equal(spawnSync(process.execPath, [script]).status, 2);
});

test("the budget sits above the measured flag-on first load", () => {
  assert.ok(FIRST_LOAD_BUDGET >= 1_950_844);
});

test("in Actions, the CLI adds its report to the job summary", async () => {
  const { readFileSync } = await import("node:fs");
  const dir = exportDir({ "__expo-metro-runtime-c.js": "a", "__common-a.js": "b", "entry-d.js": "__r(0);", "mod-b.js": "d" });
  const summary = join(dir, "summary.md");
  const script = new URL("./web-first-load-budget.mjs", import.meta.url).pathname;
  spawnSync(process.execPath, [script, dir], { env: { ...process.env, GITHUB_STEP_SUMMARY: summary } });
  const text = readFileSync(summary, "utf8");
  assert.match(text, /^## Web first load \(code split on\)/);
  assert.match(text, /```csv\nFile,Raw bytes,Gzip bytes\n/);
  assert.match(text, /OK: first load is \d+ bytes gzipped/);
});
