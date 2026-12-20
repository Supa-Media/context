/**
 * The Reserved names occupancy job (`.github/workflows/reserved-names-occupancy.yml`), run as the workflow runs it.
 *
 * Its first runs (2026-12-19, production and staging) ended in a bare exit code 1: Convex refuses a page over 32,000
 * items, `convex data --limit N` asks for N + 1 in one page, and the job asked for 1,000,000 with stderr dropped. This
 * pins the three answers the job can give: an occupancy line when one read holds the whole table, the CLI's error line
 * when the read fails, and a refusal when the table may hold more rows than one read returns (a holder it never saw).
 *
 * The step's own shell is extracted and run with a stub `npx` on PATH that answers like the Convex CLI, so this tests
 * the workflow's text rather than a copy of it. It needs `jq`, as the job does. Every value here is obviously fake.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const WORKFLOW = ".github/workflows/reserved-names-occupancy.yml";

/** The read step's `run: |` block, dedented, and its LIMIT. */
function step() {
  const text = read(WORKFLOW);
  const at = text.indexOf("run: |", text.indexOf("name: Read who holds the reserved names"));
  assert.notEqual(at, -1, "the read step must have a run block");
  const lines = text.slice(text.indexOf("\n", at) + 1).split("\n");
  const indent = lines[0].length - lines[0].trimStart().length;
  const body = [];
  for (const line of lines) {
    if (line.trim() !== "" && line.length - line.trimStart().length < indent) break;
    body.push(line.slice(indent));
  }
  const limit = /LIMIT: "(\d+)"/.exec(text);
  assert.ok(limit, "the read step sets LIMIT");
  return { script: body.join("\n"), limit: Number(limit[1]) };
}

/** Convex's own refusal: a page asks for --limit + 1 items, and more than 32,000 is refused. */
const PAGE_MAX = 32000;

/**
 * The step run in a scratch apps/convex with a stub `npx convex data`, over a names table of `rows` rows of which
 * `held` names a reserved name.
 */
function run({ rows, held = [], limit }) {
  const dir = mkdtempSync(join(tmpdir(), "occupancy-"));
  const cwd = join(dir, "apps/convex");
  mkdirSync(join(cwd, "functions/lib"), { recursive: true });
  writeFileSync(join(cwd, "functions/lib/cleanUrlReservedNames.ts"), 'export const RESERVED = [\n  "console",\n  "sign-in",\n];\n');
  const table = [...held.map((name) => ({ name, kind: "workspace" }))];
  for (let i = table.length; i < rows; i++) table.push({ name: `fake-name-${i}`, kind: "user" });
  writeFileSync(join(dir, "table.jsonl"), table.map((row) => JSON.stringify(row)).join("\n"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "npx"),
    `#!/usr/bin/env node
const args = process.argv.slice(2);
const n = Number(args[args.indexOf("--limit") + 1]);
if (n + 1 > ${PAGE_MAX}) {
  console.error("✖ Error: [CONVEX Q(_system/cli/tableData:default)] [Request ID: fake] Server Error");
  console.error("Uncaught Error: Requested too many items: " + (n + 1) + " at https://fake-deployment.example");
  process.exit(1);
}
const lines = require("fs").readFileSync(${JSON.stringify(join(dir, "table.jsonl"))}, "utf8").split("\\n").filter(Boolean);
if (lines.length) console.log(lines.slice(0, n).join("\\n"));
else console.error("There are no documents in this table.");
`,
  );
  chmodSync(join(bin, "npx"), 0o755);
  const script = step().script;
  const result = spawnSync("bash", ["-c", script], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: dir, LIMIT: String(limit ?? step().limit) },
  });
  return { code: result.status, out: result.stdout + result.stderr };
}

test("the job's LIMIT fits in one Convex page", () => {
  assert.ok(step().limit + 1 <= PAGE_MAX, `LIMIT ${step().limit} asks for more than ${PAGE_MAX} items`);
});

test("one read of the whole table answers with only names and kinds", () => {
  const { code, out } = run({ rows: 5, held: ["console"] });
  assert.equal(code, 0, out);
  assert.match(out, /rows read: 5/);
  assert.match(out, /occupancy: \{"checked":2,"held":1,"names":\[\{"name":"console","kind":"workspace"\},\{"name":"sign-in","kind":null\}\]\}/);
  assert.match(out, /::warning::1 reserved name/);
  assert.doesNotMatch(out, /fake-name-/, "no other row reaches the log");
});

test("an empty table holds nothing", () => {
  const { code, out } = run({ rows: 0 });
  assert.equal(code, 0, out);
  assert.match(out, /rows read: 0/);
  assert.match(out, /"held":0/);
});

test("a refused read says why, with the address redacted", () => {
  const { code, out } = run({ rows: 3, limit: 1000000 });
  assert.equal(code, 1, out);
  assert.match(out, /::error::convex data names failed: .*Requested too many items: 1000001/);
  assert.doesNotMatch(out, /fake-deployment/);
  assert.doesNotMatch(out, /occupancy:/);
});

test("a table as big as one read is refused rather than trusted", () => {
  const { code, out } = run({ rows: 4, limit: 4 });
  assert.equal(code, 1, out);
  assert.match(out, /::error::names has 4 or more rows/);
  assert.doesNotMatch(out, /occupancy:/);
});
