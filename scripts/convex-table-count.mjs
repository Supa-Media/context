#!/usr/bin/env node
/**
 * How many rows a Convex table holds, up to 1,000, printed as a count and never a row (a workflow log here is
 * public). Used by "Test accounts table clear" to prove the retired table is empty before its definition is deleted
 * (a schema push that drops a table still holding rows is refused). Needs CONVEX_DEPLOY_KEY.
 *
 *   node scripts/convex-table-count.mjs <table> [--expect-empty]
 *   node scripts/convex-table-count.mjs --self-test
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Rows in `convex data --format jsonl` output: one JSON object with an `_id` per line. */
export function countRows(output) {
  return String(output)
    .split("\n")
    .filter((line) => /^\s*\{.*"_id"\s*:/.test(line)).length;
}

function selfTest() {
  const ok = (cond, what) => {
    if (!cond) throw new Error(`self-test: ${what}`);
  };
  ok(countRows("") === 0, "nothing is no rows");
  ok(countRows('{"_id":"a","x":1}\n{"_id":"b"}\n') === 2, "two rows");
  ok(countRows("There are no documents in this table.\n") === 0, "a message is not a row");
  console.log("convex-table-count: self-test passed");
}

function main(args) {
  if (args.includes("--self-test")) return selfTest();
  const table = args.find((arg) => !arg.startsWith("--"));
  if (!table || !/^\w+$/.test(table)) throw new Error("usage: convex-table-count.mjs <table> [--expect-empty]");
  const out = execFileSync("npx", ["convex", "data", table, "--limit", "1000", "--format", "jsonl"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 64 * 1024 * 1024,
  });
  const rows = countRows(out);
  console.log(`${table}: ${rows} row(s)${rows >= 1000 ? " or more" : ""}`);
  if (args.includes("--expect-empty") && rows > 0) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
