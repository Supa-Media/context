#!/usr/bin/env node
/**
 * CLI for the SUPA-432 route 2 preview runner support (PR A, inert until a pull request carries `preview-runner`):
 *
 *   render-runner --pr <N> --labelled yes|no --template <wrangler.jsonc> --out <file>
 *   render-emulators --pr <N> --labelled yes|no --template <wrangler.jsonc> --out <file>
 *   render-standin --pr <N> --template <wrangler.jsonc> --out <file>
 *   verify-artifact --dir <dir>
 *   validate-runner --pr <N> --labelled yes|no --config <file>
 *   teardown --pr <N>
 *
 * It never prints a secret or a workers.dev subdomain.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { parseJsonc } from "../../packages/sandbox/src/config.mjs";
import {
  previewRunnerConfigProblems,
  renderEmulatorsPreviewConfig,
  renderPreviewRunnerConfig,
  standinName,
  validPr,
  validateRunnerArtifact,
} from "./previewTrust.mjs";
import { cloudflareApi, deleteRunnerPreview } from "./previewTeardown.mjs";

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

/** Stand-in Worker config: a private Worker on workers.dev off, one module, no bindings, no secrets. */
export function renderStandinConfig(template, pr) {
  const prText = validPr(pr);
  if (!template || typeof template !== "object" || Array.isArray(template)) throw new Error("stand-in template is not an object");
  if (template.workers_dev !== false) throw new Error("stand-in template must disable workers_dev");
  if (template.routes !== undefined || template.route !== undefined) throw new Error("stand-in template must have no routes");
  if (template.services !== undefined || template.durable_objects !== undefined) throw new Error("stand-in template must have no bindings");
  if (template.vars !== undefined) throw new Error("stand-in template must have no vars");
  return JSON.stringify({
    name: standinName(prText),
    main: template.main ?? "index.mjs",
    compatibility_date: template.compatibility_date,
    workers_dev: false,
    observability: { enabled: true },
  }, null, 2) + "\n";
}

function run(argv) {
  const [command, ...rest] = argv;
  const args = argMap(rest);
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
    const template = parseJsonc(readFileSync(args.template, "utf8"));
    const text = renderStandinConfig(template, args.pr);
    mkdirSync(dirname(args.out), { recursive: true });
    writeFileSync(args.out, text);
    process.stdout.write(`rendered preview stand-in config for pr${validPr(args.pr)}\n`);
    return 0;
  }
  if (command === "verify-artifact") {
    let names;
    try {
      names = readdirSync(args.dir);
    } catch (error) {
      throw new Error(`runner artifact directory cannot be read: ${error.message}`);
    }
    const manifestPath = `${args.dir}/manifest.json`;
    const bundlePath = `${args.dir}/worker.js`;
    let manifest = null;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch {
      manifest = null;
    }
    let bundle = null;
    try {
      bundle = readFileSync(bundlePath);
    } catch {
      bundle = null;
    }
    const result = validateRunnerArtifact({ files: names, manifest, bundle });
    if (!result.ok) {
      for (const problem of result.problems) process.stderr.write(`${problem}\n`);
      return 1;
    }
    process.stdout.write(`runner artifact ok (${manifest.bytes} bytes, sha256 ${manifest.sha256})\n`);
    return 0;
  }
  if (command === "validate-runner") {
    const config = parseJsonc(readFileSync(args.config, "utf8"));
    const problems = previewRunnerConfigProblems(config, { pr: args.pr, labelled: labelledOf(args.labelled) });
    for (const problem of problems) process.stderr.write(`${problem}\n`);
    if (problems.length === 0) process.stdout.write("runner preview config ok\n");
    return problems.length === 0 ? 0 : 1;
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
  throw new Error("usage: preview-config.mjs render-runner|render-emulators|render-standin|verify-artifact|validate-runner|teardown ...");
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
