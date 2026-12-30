#!/usr/bin/env node
/**
 * `pnpm check` in a bot's box on the shared server, and `pnpm check:quick` anywhere: what steers a change while it is
 * being written, in a minute at most (decided by Dev2, 2026-12-26;
 * docs/decisions/testing/ci-pipelines.md#the-server-runs-a-one-minute-check).
 *
 *  - the fast guards, several at once;
 *  - the typecheck of the app or the backend, whichever the change reaches, with TypeScript's native compiler;
 *  - the architecture check;
 *  - the tests nearest the change, which stop at the time limit.
 *
 * Nothing is lost by stopping early: a pull request still waits for the full `pnpm check` on GitHub, with TypeScript 5,
 * and every suite runs whole before a deploy.
 */
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { architectureCommand, newLockfileOnly } from "./precheck-architecture.mjs";
import { SDK_CHECK, baseRef, description, isDirectRun, runShell, scriptsToRun } from "./precheck.mjs";
import { changedFiles, reachesSuite } from "./precheck-tests.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const LIMIT_MS = 60_000;
/** Left at the end for the tests' own shutdown and the last lines. */
const SPARE_MS = 4_000;
/** The guards are light, but each is its own Node process. */
const GUARDS_AT_ONCE = 4;
/** In a package of its own: installed at the root, it takes over the `tsc` that the production deploy runs. */
const TYPESCRIPT = join(ROOT, "packages/native-typescript/node_modules/typescript-native/bin/tsc");

/** The compiler's errors in our own files. A package's shipped source is checked with TypeScript 5, on GitHub. */
export const ownErrors = (output) => output.split("\n").filter((line) => /\berror TS\d+:/.test(line) && !/(^|\/)node_modules\//.test(line));

async function typecheck(app) {
  const args = [TYPESCRIPT, "--noEmit", "-p", ".", "--checkers", "2", "--tsBuildInfoFile", "quick.tsbuildinfo", "--pretty", "false"];
  const child = spawn(process.execPath, args, { cwd: join(ROOT, "apps", app), stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (output += chunk));
  const status = await new Promise((resolve) => {
    child.on("error", (error) => {
      output += error.message;
      resolve(null);
    });
    child.on("close", resolve);
  });
  const errors = ownErrors(output);
  for (const line of errors) console.log(`[typecheck ${app}] ${line}`);
  // A finished check exits 0, or not 0 with errors listed. Anything else is a compiler that never answered.
  if (status === 0 || errors.length) return errors.length ? 1 : 0;
  if (/\berror TS\d+:/.test(output)) return 0;
  console.error(`[typecheck ${app}] the compiler did not finish (exit ${status}): ${output.slice(0, 2000)}`);
  return 1;
}

/** These read the pull request's description, so they have nothing to say before there is one. */
const READS_DESCRIPTION = /pr-follows\.mjs|check-pr-project-link\.mjs/;

/** Runs a shell command and prints what it said only when it failed. */
function quietShell(name, command, env) {
  return new Promise((resolve) => {
    const child = spawn("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", command], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
    const said = [];
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => said.push(chunk));
    child.on("error", () => resolve(1));
    child.on("close", (code) => {
      if (code !== 0) for (const line of Buffer.concat(said).toString().trimEnd().split("\n").slice(-60)) console.log(`[${name}] ${line}`);
      resolve(code ?? 1);
    });
  });
}

async function guards(env) {
  const all = scriptsToRun(readFileSync(join(ROOT, ".github/workflows/fast-guards.yml"), "utf8"));
  all.push(SDK_CHECK);
  const scripts = env.TEX_PR_BODY ? all : all.filter((script) => !READS_DESCRIPTION.test(script));
  return runGuards(scripts, env, quietShell);
}

export async function runGuards(scripts, env, run) {
  // The first writes the description that later ones read.
  let worst = await run("guard 1", scripts[0], env);
  let next = 1;
  const lane = async () => {
    while (next < scripts.length) {
      const index = next++;
      const status = await run(`guard ${index + 1}`, scripts[index], env);
      // Read worst after awaiting. Another lane may have failed while this one ran.
      worst = Math.max(worst, status);
    }
  };
  await Promise.all(Array.from({ length: GUARDS_AT_ONCE }, lane));
  return worst;
}

async function main() {
  const started = Date.now();
  const ref = baseRef();
  if (!ref) throw new Error("no origin/main or main to diff against");
  const base = spawnSync("git", ["merge-base", "HEAD", ref], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  const env = { ...process.env, BASE_SHA: base, TEX_PR_BODY: description(), RUNNER_TEMP: process.env.RUNNER_TEMP || tmpdir() };
  const changed = changedFiles(ROOT, base);
  const timed = async (name, work) => {
    const code = await work();
    return { name, code, seconds: ((Date.now() - started) / 1000).toFixed(1) };
  };
  // The typecheck peaks at 2.8 GB and three test workers at about 3, so in a 6 GB box they take turns.
  const apps = ["mobile", "convex"].filter((app) => reachesSuite(ROOT, app, changed).length > 0);
  const guarding = timed("fast guards", () => guards(env));
  const shaping = timed("architecture check", () => quietShell("architecture", architectureCommand(ref, newLockfileOnly(ROOT, base)), env));
  const results = [];
  for (const app of apps) results.push(await timed(`${app} typecheck`, () => typecheck(app)));
  results.push(
    await timed("nearest tests", () => runShell("tests", `node scripts/precheck-tests.mjs --quick-until ${started + LIMIT_MS - SPARE_MS}`, env)),
    await guarding,
    await shaping,
  );
  for (const { name, code, seconds } of results) console.log(`quick check: ${name} ${code === 0 ? "passed" : "failed"}, done at ${seconds}s`);
  const failed = results.filter(({ code }) => code !== 0).map(({ name }) => name);
  console.log(`quick check: ${failed.length ? `${failed.join(", ")} failed` : "passed"} in ${((Date.now() - started) / 1000).toFixed(1)}s. GitHub runs the rest when the pull request is open.`);
  return failed.length ? 1 : 0;
}

if (isDirectRun(import.meta.url, process.argv[1])) process.exitCode = await main();
