/**
 * `pnpm test`: every gateway test entry point, at the same time.
 *
 * They used to run one after another (`node test/test.mjs && node --test …`).
 * None shares state with another — each is its own process — so running them
 * side by side changes nothing but the wall time, which becomes the slowest
 * one's rather than the sum. Each one's output is printed whole when it ends,
 * so the log reads the same as before, and the run fails if any of them does:
 * a non-zero exit, a signal, or an entry that never started all count.
 */
import { spawn } from "node:child_process";

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import testWorkers from "../../../scripts/test-workers.cjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// The `node --test` files, one path per line. They lived on one line of
// package.json's `test:unit`, so any two branches that each added a test
// conflicted there; a line per file is merged by git on its own
// (`merge=union` in .gitattributes), and a duplicate a union leaves is dropped.
// A new test goes in `unit.list`; `unit.earlier.list` holds the older ones, so neither passes the 1,000-line limit. The
// guard "every node:test file is listed" stays in `unit.list`, and fails if the other file is ever lost.
const LISTS = ["test/unit.earlier.list", "test/unit.list"].filter((list) => list === "test/unit.list" || existsSync(join(ROOT, list)));
const unit = [...new Set(LISTS.flatMap((list) => readFileSync(join(ROOT, list), "utf8").split("\n")).map((line) => line.trim()).filter(Boolean))];
const missing = unit.filter((file) => !existsSync(join(ROOT, file)));
if (!unit.length || missing.length) throw new Error(`test/unit.list names files that do not exist: ${missing.join(", ") || "(empty list)"}`);

// The texting Worker's TypeScript, which the gateway's chat object runs as it is (`src/texChat.js`), loaded the way
// the deploy's bundler loads it (`test/tsHook.mjs`). Node passes these to each `--test` file's own process.
const TS = ["--experimental-transform-types", "--disable-warning=ExperimentalWarning", "--import", "./test/tsRegister.mjs"];
// test/isolated.mjs's suites, split across this many processes (see its header).
const ISOLATED_SHARDS = 3;
// Every `node --test` run, the whole unit list or the `--only` files, takes the same flags from here.
const boxed = testWorkers.boxedTestWorkers();
const unitArgs = (files, extra = []) => [...TS, "--test", "--test-timeout=120000", ...(boxed === undefined ? [] : [`--test-concurrency=${boxed}`]), ...extra, ...files];
// The integration entries load gateway code too, so they take the hook that loads a `.wasm` import as Wrangler does
// (`test/tsHook.mjs`, `src/search/grepEngine.js`).
const HOOK = ["--import", "./test/tsRegister.mjs"];
const ENTRIES = [
  ["test.mjs", [...HOOK, "test/test.mjs"]],
  ...Array.from({ length: ISOLATED_SHARDS }, (_, shard) => [
    `isolated.mjs ${shard + 1}/${ISOLATED_SHARDS}`,
    [...HOOK, "test/isolated.mjs", String(shard), String(ISOLATED_SHARDS)],
  ]),
  ["bulkMoves.mjs move", [...HOOK, "test/bulkMoves.mjs", "move"]],
  ["bulkMoves.mjs folder", [...HOOK, "test/bulkMoves.mjs", "folder"]],
  // One test that never settles fails by its name after two minutes, rather than holding its slice to the job timeout.
  ["node --test", unitArgs(unit)],
];
// `pnpm test:unit` (`run.mjs unit`) runs the `node --test` entry alone, and
// `run.mjs integration` runs every other one. CI runs the two halves as two
// jobs on two runners: on one, all of them together are bound by its four
// cores, not by the slowest entry.
const MODES = {
  unit: ([name]) => name === "node --test",
  integration: ([name]) => name !== "node --test",
};
const mode = process.argv[2];
if (mode !== undefined && !MODES[mode]) throw new Error(`run.mjs takes no argument, "unit" or "integration", not ${JSON.stringify(mode)}`);
// `run.mjs unit 2/3` runs the second of three slices of the unit files
// (`node --test --test-shard`, which splits by file), so CI can run them on
// three runners at once (2026-11-02): on one, they took 110 seconds, the
// longest job on every gateway pull request.
// `run.mjs unit --only <file...>` runs just those unit files (paths as unit.list names them, relative to apps/mcp).
// The precheck runs only the files a change reaches (scripts/precheck-tests.mjs). A file not on the list is an error,
// so a typo cannot quietly run nothing and pass.
const onlyFiles = process.argv[3] === "--only" ? process.argv.slice(4) : null;
if (onlyFiles) {
  if (mode !== "unit") throw new Error(`only "unit" takes --only, not ${JSON.stringify(mode)}`);
  if (onlyFiles.length === 0) throw new Error("--only takes one or more test files named in test/unit.list");
  const listed = new Set(unit);
  const unlisted = onlyFiles.filter((file) => !listed.has(file));
  if (unlisted.length) throw new Error(`--only names files that test/unit.list does not: ${unlisted.join(", ")}`);
}
// A bot's machine is billed by the processor second and GitHub runs these (SUPA-403). The integration half is allowed:
// `pnpm check` runs it for every gateway change. The rule is scripts/bot-machine.mjs; it is repeated here because this
// file also runs copied into a fixture without that one.
const { INBOX_BOT, CI, HEAVY_LOCK, BOT_LEAVE_FULL_RUNS, BOT_FULL_RUN, BOT_RUN_DIR } = process.env;
if (!onlyFiles && mode !== "integration" && INBOX_BOT && !CI && BOT_LEAVE_FULL_RUNS === "1" && HEAVY_LOCK !== "0" &&!BOT_FULL_RUN?.trim() && existsSync(BOT_RUN_DIR || "/tmp/botrun")) {
  console.error("Not started: this would run a whole gateway suite on a bot's machine, and GitHub runs it on main.\n" +
    'Name files with `node test/run.mjs unit --only <file...>`, or put BOT_FULL_RUN="<why>" in front.');
  process.exit(3);
}
// `integration` is one suite of its own; the unit files are the many.
testWorkers.refuseWholeSuite(onlyFiles ?? (mode === "integration" ? [mode] : []), "node test/run.mjs unit --only test/<file>");
const shard = onlyFiles ? undefined : process.argv[3];
if (shard !== undefined) {
  const [index, total] = shard.split("/").map(Number);
  if (mode !== "unit" || !/^\d+\/\d+$/.test(shard) || index < 1 || index > total) {
    throw new Error(`only "unit" takes a shard, as INDEX/TOTAL with 1 <= INDEX <= TOTAL, not ${JSON.stringify(shard)}`);
  }
}
const selected = onlyFiles ? [["node --test", unitArgs(onlyFiles)]] : ENTRIES;
const only = (mode ? selected.filter(MODES[mode]) : selected).map(([name, args]) =>
  shard && name === "node --test" ? [`${name} ${shard}`, unitArgs(unit, [`--test-shard=${shard}`])] : [name, args],
);

const STUCK_MS = Number(process.env.TEST_STUCK_MS) || 7 * 60_000;

function run([name, args]) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    const output = [];
    // Named files are one entry, printed as it runs: the quick check may stop it, and reads what failed until then.
    const print = onlyFiles ? (chunk) => process.stdout.write(chunk) : (chunk) => output.push(chunk);
    child.stdout.on("data", print);
    child.stderr.on("data", print);
    // An entry still running after STUCK_MS is stopped and its output so far printed, so a hang in CI names the
    // test it hung in instead of a job cancelled at its timeout with nothing printed (2026-11-14).
    const stuck = setTimeout(() => {
      output.push(Buffer.from(`\n${name} still running after ${STUCK_MS / 1000}s: stopped; the output above ends where it hung\n`));
      child.kill("SIGKILL");
    }, STUCK_MS);
    const done = (ok, detail) => {
      clearTimeout(stuck);
      resolve({ name, ok, output, detail, seconds: Math.round((Date.now() - started) / 1000) });
    };
    child.on("error", (error) => done(false, error.message));
    child.on("close", (code, signal) => done(code === 0, signal ? `signal ${signal}` : `exit ${code}`));
  });
}

const results = await Promise.all(only.map(run));
for (const { name, ok, output, detail, seconds } of results) {
  process.stdout.write(`\n===== ${name} (${detail}, ${seconds}s) =====\n`);
  process.stdout.write(Buffer.concat(output));
  if (!ok) process.stdout.write(`\n${name} FAILED (${detail})\n`);
}
const failed = results.filter((result) => !result.ok).map((result) => result.name);
console.log(failed.length ? `\nFAILED: ${failed.join(", ")}` : `\nAll ${results.length} gateway test entry points passed.`);
process.exitCode = failed.length ? 1 : 0;
