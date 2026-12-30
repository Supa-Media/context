#!/usr/bin/env node
/**
 * CLI for SUPA-432 route 2 preview-runner support (PR A). All config templates and validation run from main.
 *
 *   build    --pr <N> --out <dir> --template <wrangler.jsonc> --source <entry>
 *   prepare  --pr <N> --dir <artifact-dir> --out-dir <config-dir> [--runner-template <file>] [--standin-template <file>]
 *   finish   --pr <N> --config <runner-wrangler.json> --out-dir <qa-dir>
 *   teardown --pr <N>
 *
 * Also: verify-artifact --dir <dir>, render-runner, render-standin, validate-runner.
 * It never prints a secret or a workers.dev subdomain.
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseJsonc } from "../packages/sandbox/src/config.mjs";
import {
  previewRunnerConfigProblems,
  renderEmulatorsPreviewConfig,
  renderPreviewRunnerConfig,
  renderStandinConfig,
  runnerName,
  standinConfigProblems,
  validPr,
  validateRunnerArtifact,
} from "./lib/previewRunnerTrust.mjs";
import { cloudflareApi, deleteRunnerPreview } from "./lib/previewRunnerTeardown.mjs";

const WORKSPACE = process.env.GITHUB_WORKSPACE || new URL("..", import.meta.url).pathname;
const R = (path) => join(WORKSPACE, path);

/** Resolve a CLI path against the workspace root so it does not depend on the command's cwd (for example pnpm --dir). */
export function resolveWorkspacePath(value, workspace = WORKSPACE) {
  return isAbsolute(value) ? value : join(workspace, value);
}

function argMap(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key?.startsWith("--") || value === undefined || value.startsWith("--")) {
      throw new Error(`expected --name value pairs, got "${key ?? ""}"`);
    }
    out[key.slice(2)] = value;
  }
  return out;
}

const labelledOf = (value) => {
  if (value === "yes") return true;
  if (value === "no") return false;
  throw new Error("--labelled must be yes or no");
};

function readArtifact(dir) {
  let names;
  try {
    names = readdirSync(dir);
  } catch (error) {
    throw new Error(`runner artifact directory cannot be read: ${error.message}`);
  }
  let manifest = null;
  try {
    manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  } catch {
    manifest = null;
  }
  let bundle = null;
  try {
    bundle = readFileSync(join(dir, "worker.js"));
  } catch {
    bundle = null;
  }
  return { names, manifest, bundle };
}

function failProblems(problems) {
  for (const problem of problems) process.stderr.write(`${problem}\n`);
  return 1;
}

function renderRunnerFile(templatePath, pr, outPath) {
  const template = parseJsonc(readFileSync(templatePath, "utf8"));
  const text = renderPreviewRunnerConfig(template, { pr, labelled: true });
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, text);
}

function renderStandinFile(templatePath, pr, outPath) {
  const template = parseJsonc(readFileSync(templatePath, "utf8"));
  const text = renderStandinConfig(template, pr);
  const config = JSON.parse(text);
  const problems = standinConfigProblems(config, { pr });
  if (problems.length > 0) throw new Error(`generated stand-in preview config refused: ${problems.join("; ")}`);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, text);
}

function wrangler(args, { input, env = process.env } = {}) {
  const result = spawnSync("pnpm", ["--dir", "apps/mcp", "exec", "wrangler", ...args], {
    cwd: WORKSPACE,
    env,
    encoding: "utf8",
    input,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (result.stdout) process.stderr.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    throw new Error(`wrangler ${args.slice(0, 2).join(" ")} failed with exit code ${result.status}`);
  }
  return result;
}

function build(args) {
  const pr = validPr(args.pr);
  const out = args.out;
  const template = resolveWorkspacePath(args.template ?? "infra/bot-runner/wrangler.jsonc");
  const source = resolveWorkspacePath(args.source ?? "infra/bot-runner/src/index.js");
  const temp = mkdtempSync(join(tmpdir(), "preview-runner-build-"));
  try {
    const configPath = join(temp, "runner.wrangler.json");
    renderRunnerFile(template, pr, configPath);
    const bundleOut = join(temp, "bundle");
    mkdirSync(bundleOut, { recursive: true });
    wrangler([
      "deploy", source, "--dry-run", "--outdir", bundleOut,
      "--config", configPath, "--env", "preview", "--name", runnerName(pr),
    ]);
    const emitted = readdirSync(bundleOut).filter((name) => name.endsWith(".js") && !name.endsWith(".map"));
    if (emitted.length !== 1) throw new Error(`expected one bundled worker script, found ${emitted.length}: ${emitted.join(", ")}`);
    mkdirSync(out, { recursive: true });
    copyFileSync(join(bundleOut, emitted[0]), join(out, "worker.js"));
    const bytes = readFileSync(join(out, "worker.js"));
    const manifest = { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
    writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest));
    const checked = validateRunnerArtifact({ files: readdirSync(out), manifest, bundle: bytes });
    if (!checked.ok) return failProblems(checked.problems);
    process.stdout.write(`built preview runner artifact for ${runnerName(pr)} (${manifest.bytes} bytes)\n`);
    return 0;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function prepare(args) {
  const pr = validPr(args.pr);
  const artifact = readArtifact(args.dir);
  const checked = validateRunnerArtifact({ files: artifact.names, manifest: artifact.manifest, bundle: artifact.bundle });
  if (!checked.ok) return failProblems(checked.problems);
  const outDir = args["out-dir"];
  renderRunnerFile(args["runner-template"] ?? R("infra/bot-runner/wrangler.jsonc"), pr, join(outDir, "runner.wrangler.json"));
  renderStandinFile(args["standin-template"] ?? R("infra/preview-standin/wrangler.jsonc"), pr, join(outDir, "standin.wrangler.json"));
  process.stdout.write(`verified artifact and rendered preview configs for ${runnerName(pr)}\n`);
  return 0;
}

function finish(args) {
  const pr = validPr(args.pr);
  const name = runnerName(pr);
  const config = args.config;
  const outDir = args["out-dir"];
  if (!process.env.CLOUDFLARE_API_TOKEN || !process.env.CLOUDFLARE_ACCOUNT_ID) {
    throw new Error("finish needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID");
  }
  const secret = randomBytes(32).toString("hex");
  wrangler(["secret", "put", "QA_DRIVER_SECRET", "--config", config, "--name", name], { input: secret });
  const listed = wrangler(["secret", "list", "--format", "json", "--config", config, "--name", name]);
  const guard = spawnSync(process.execPath, [R("packages/sandbox/src/guards.mjs"), "worker-secrets", name], {
    cwd: R("."),
    input: listed.stdout,
    encoding: "utf8",
  });
  if (guard.status !== 0) {
    if (guard.stdout) process.stderr.write(guard.stdout);
    if (guard.stderr) process.stderr.write(guard.stderr);
    return 1;
  }
  const rows = JSON.parse(listed.stdout);
  const names = (Array.isArray(rows) ? rows : []).map((row) => row?.name).filter(Boolean);
  if (names.length !== 1 || names[0] !== "QA_DRIVER_SECRET") {
    return failProblems([`preview runner secret list must hold only QA_DRIVER_SECRET; found ${names.join(", ") || "none"}`]);
  }
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "secret"), secret);
  chmodSync(join(outDir, "secret"), 0o600);
  process.stdout.write(`set QA_DRIVER_SECRET on ${name} and verified its secret list holds no other name\n`);
  return 0;
}

function run(argv) {
  const [command, ...rest] = argv;
  const args = argMap(rest);
  if (command === "build") return build(args);
  if (command === "prepare") return prepare(args);
  if (command === "finish") return finish(args);
  if (command === "render-runner") {
    const template = parseJsonc(readFileSync(args.template, "utf8"));
    const text = renderPreviewRunnerConfig(template, { pr: args.pr, labelled: labelledOf(args.labelled) });
    mkdirSync(dirname(args.out), { recursive: true });
    writeFileSync(args.out, text);
    process.stdout.write(`rendered preview runner config for pr${validPr(args.pr)}\n`);
    return 0;
  }
  if (command === "render-emulators") {
    const template = parseJsonc(readFileSync(args.template, "utf8"));
    const text = renderEmulatorsPreviewConfig(template, { pr: args.pr, labelled: labelledOf(args.labelled) });
    mkdirSync(dirname(args.out), { recursive: true });
    writeFileSync(args.out, text);
    process.stdout.write(`rendered preview emulators config for pr${validPr(args.pr)}\n`);
    return 0;
  }
  if (command === "render-standin") {
    renderStandinFile(args.template, args.pr, args.out);
    process.stdout.write(`rendered preview stand-in config for pr${validPr(args.pr)}\n`);
    return 0;
  }
  if (command === "verify-artifact") {
    const artifact = readArtifact(args.dir);
    const result = validateRunnerArtifact({ files: artifact.names, manifest: artifact.manifest, bundle: artifact.bundle });
    if (!result.ok) return failProblems(result.problems);
    process.stdout.write(`runner artifact ok (${artifact.manifest.bytes} bytes, sha256 ${artifact.manifest.sha256})\n`);
    return 0;
  }
  if (command === "validate-runner") {
    const config = parseJsonc(readFileSync(args.config, "utf8"));
    const section = config?.env?.preview ?? config;
    const problems = previewRunnerConfigProblems(section, { pr: args.pr, labelled: labelledOf(args.labelled) });
    if (problems.length === 0) process.stdout.write("runner preview config ok\n");
    return problems.length === 0 ? 0 : failProblems(problems);
  }
  if (command === "teardown") {
    validPr(args.pr);
    if (!process.env.CLOUDFLARE_API_TOKEN || !process.env.CLOUDFLARE_ACCOUNT_ID) {
      throw new Error("teardown needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID");
    }
    deleteRunnerPreview({
      env: { CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID },
      pr: args.pr,
      api: cloudflareApi(process.env.CLOUDFLARE_API_TOKEN),
    }).then(({ leftovers }) => {
      process.exitCode = leftovers.length > 0 ? 1 : 0;
    }).catch((error) => {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    });
    return null;
  }
  throw new Error("usage: preview-runner.mjs build|prepare|finish|teardown|render-runner|render-emulators|render-standin|verify-artifact|validate-runner ...");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const code = run(process.argv.slice(2));
    if (code !== null) process.exitCode = code;
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
