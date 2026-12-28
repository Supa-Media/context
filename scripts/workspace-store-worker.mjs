#!/usr/bin/env node
/**
 * The workspace objects' own Worker (infra/workspace-store, SUPA-242 piece 5): its config, the gateway's binding
 * to it, and a deploy that leaves the objects running when nothing of theirs changed.
 *
 *   node scripts/workspace-store-worker.mjs config  <gateway wrangler.toml> <env|production>
 *   node scripts/workspace-store-worker.mjs gateway <gateway wrangler.toml> <env|production>
 *   node scripts/workspace-store-worker.mjs deploy  <env|production> [--before-gateway] [SECRET ...]
 *   node scripts/workspace-store-worker.mjs email   <email wrangler.jsonc> <env|production>
 *
 * `config` writes infra/workspace-store/wrangler.generated.json from the gateway's config: the same compatibility
 * date, flags, placement, observability, vars and bindings, so the object sees what it saw inside the gateway.
 * Every Durable Object class the gateway holds itself is reached back in the gateway by `script_name`, and
 * `WorkspaceStore` is this Worker's own, taken over from the gateway by Cloudflare's class transfer migration
 * (with its data, as Tex's objects moved to Tex's Worker on 2026-11-28).
 *
 * `gateway` rewrites the gateway's config in place so its `WORKSPACE_STORE` binding names this Worker. The deploy
 * then waits for the class to be there (scripts/wait-durable-object-home.mjs) before it deploys the gateway.
 *
 * `deploy` builds the Worker without uploading it, and hashes the bundle, the generated config and the secrets'
 * values into one tag. When the live version already carries that tag it deploys nothing, so the objects are not
 * restarted; otherwise it deploys once, with its secrets on the same version (`--secrets-file`), and the new tag.
 * With `--before-gateway` it leaves out a binding to a gateway class the live gateway does not have yet: Cloudflare
 * refuses it (code 10061), and this Worker deploys first, so a new class stopped every deploy (context#1780,
 * 2026-12-24). The workflow deploys again without the flag once the gateway is out, which adds the binding, and
 * deploys nothing when none was left out.
 * In production `deploy` first deploys the receiver of the objects' call records (infra/workspace-store/heavy-calls),
 * because Cloudflare refuses a config that names a receiver which does not exist. It holds nothing, so it goes out on
 * every run and restarts no object. If it fails, the deploy warns and goes on with the receiver already live.
 * Only the tag is printed, never a value. Each SECRET is read from the environment, as in scripts/worker-secrets.mjs.
 *
 * The switch (GitHub environment variable `WORKSPACE_STORE_WORKER`, off unless "on"): while off the deploy
 * workflows run none of this and the gateway keeps holding the class, as before. Turning it on is one-way for
 * the data: the first deploy transfers the class here. Turning it off again needs the reverse transfer (a
 * gateway migration `transferred_classes` from this Worker) in the same change, never the switch alone.
 */

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { listNamespaces, missingFrom } from "./wait-durable-object-home.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const STORE_DIR = join(ROOT, "infra/workspace-store");
export const GENERATED = "wrangler.generated.json";
/** What `deploy --before-gateway` uploads when it leaves a binding out; removed after the deploy. */
const BEFORE_GATEWAY = "wrangler.before-gateway.json";
export const CLASS_NAME = "WorkspaceStore";
export const BINDING = "WORKSPACE_STORE";
/**
 * How the objects reach the gateway's `TexBotGate` (apps/mcp/src/index.js, SUPA-367). Inside the gateway they find it on
 * `ctx.exports`; here nothing exports it, and without this binding no message to a bot on Tex's system reaches Tex.
 */
export const GATE_BINDING = "TEX_BOT_GATE";
/** The first and only migration of this Worker: taking the class, with its data, from the gateway. */
export const TRANSFER_TAG = "v1-workspace-store-transfer";
/** The Worker that logs the objects' heavy calls, from Cloudflare's record of each (heavy-calls/index.js). */
export const RECEIVER = "context-heavy-calls";
const RECEIVER_CONFIG = "heavy-calls/wrangler.toml";

/** This Worker's script name for a gateway script name: `context-mcp` → `context-workspace-store`. */
export function storeName(gatewayName) {
  if (gatewayName === "context-mcp") return "context-workspace-store";
  if (gatewayName.startsWith("context-mcp-")) return `context-workspace-store-${gatewayName.slice("context-mcp-".length)}`;
  throw new Error(`no workspace store Worker name for gateway "${gatewayName}"`);
}

/**
 * The store Worker's config (wrangler JSON) from the gateway's resolved config (wrangler's `unstable_readConfig`).
 * Copies what the object can read; leaves out what only the gateway serves (routes, crons, assets, its own
 * migrations).
 */
export function storeConfig(gateway) {
  const name = storeName(gateway.name);
  const bindings = gateway.durable_objects.bindings.map((binding) => {
    if (binding.class_name === CLASS_NAME && !binding.script_name) return { name: binding.name, class_name: CLASS_NAME };
    if (binding.script_name) return { ...binding };
    return { name: binding.name, class_name: binding.class_name, script_name: gateway.name };
  });
  if (!bindings.some((binding) => binding.name === BINDING && binding.class_name === CLASS_NAME && !binding.script_name)) {
    throw new Error(`the gateway config has no ${BINDING} binding to its own ${CLASS_NAME}`);
  }
  const config = {
    name,
    main: "src/index.js",
    compatibility_date: gateway.compatibility_date,
    compatibility_flags: gateway.compatibility_flags ?? [],
    workers_dev: false,
    preview_urls: false,
    placement: gateway.placement,
    observability: gateway.observability,
    vars: gateway.vars ?? {},
    durable_objects: { bindings },
    migrations: [
      { tag: TRANSFER_TAG, transferred_classes: [{ from: CLASS_NAME, from_script: gateway.name, to: CLASS_NAME }] },
    ],
    services: [...(gateway.services ?? []), { binding: GATE_BINDING, service: gateway.name, entrypoint: "TexBotGate" }],
    analytics_engine_datasets: gateway.analytics_engine_datasets ?? [],
  };
  for (const key of ["ai", "images", "version_metadata", "browser"]) if (gateway[key]) config[key] = gateway[key];
  for (const key of ["vectorize", "r2_buckets", "d1_databases", "kv_namespaces", "hyperdrive", "secrets_store_secrets", "ratelimits", "worker_loaders"]) {
    if (Array.isArray(gateway[key]) && gateway[key].length > 0) config[key] = gateway[key];
  }
  // Production's objects only: staging's and a preview's calls are nobody's to read.
  if (name === storeName("context-mcp")) config.tail_consumers = [{ service: RECEIVER }];
  if (gateway.queues?.producers?.length) config.queues = { producers: gateway.queues.producers };
  for (const key of Object.keys(config)) if (config[key] === undefined) delete config[key];
  return config;
}

/**
 * The gateway's wrangler.toml with its `WORKSPACE_STORE` binding in `env` ("production" = top level) naming the
 * store Worker. A binding that already names it is left alone; any other shape is refused rather than guessed.
 */
export function gatewayToml(toml, env, scriptName) {
  const header = env === "production" ? "[[durable_objects.bindings]]" : `[[env.${env}.durable_objects.bindings]]`;
  const lines = toml.split("\n");
  let inBlock = false;
  let block = null;
  const blocks = [];
  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (line.startsWith("[")) {
      inBlock = line === header;
      block = inBlock ? { name: null, className: null, scriptName: null, classLine: -1 } : null;
      if (block) blocks.push(block);
      return;
    }
    if (!inBlock) return;
    const match = /^(name|class_name|script_name)\s*=\s*"([^"]+)"/.exec(line);
    if (!match) return;
    if (match[1] === "name") block.name = match[2];
    if (match[1] === "class_name") {
      block.className = match[2];
      block.classLine = index;
    }
    if (match[1] === "script_name") block.scriptName = match[2];
  });
  const found = blocks.filter((entry) => entry.name === BINDING);
  if (found.length !== 1 || found[0].className !== CLASS_NAME) {
    throw new Error(`expected one ${BINDING} binding to ${CLASS_NAME} under ${header}, found ${found.length}`);
  }
  const [binding] = found;
  if (binding.scriptName === scriptName) return toml;
  if (binding.scriptName) throw new Error(`${BINDING} already names script "${binding.scriptName}"`);
  lines.splice(binding.classLine + 1, 0, `script_name = "${scriptName}"`);
  return lines.join("\n");
}

/**
 * The email Worker's wrangler.jsonc (infra/email-worker) with its `WORKSPACE_STORE` binding in `env` naming the
 * store Worker. The email Worker files mail into workspace objects by `script_name`; once the class has moved, a
 * binding still naming the gateway is refused by Cloudflare (code 10061) and the email deploy fails. The file is
 * JSONC with comments, so the one binding line is rewritten in place rather than parsed and re-serialised. A binding
 * that already names the store Worker is left alone; any other shape is refused rather than guessed.
 */
export function emailJsonc(jsonc, env, gatewayName, scriptName) {
  const pattern = /("class_name"\s*:\s*"WorkspaceStore"\s*,\s*"script_name"\s*:\s*")([^"]+)(")/g;
  const lines = [...jsonc.matchAll(pattern)];
  const wanted = lines.filter((match) => match[2] === gatewayName || match[2] === scriptName);
  if (wanted.length !== 1) {
    throw new Error(`expected one ${BINDING} binding to ${CLASS_NAME} on "${gatewayName}" for ${env}, found ${wanted.length}`);
  }
  const [match] = wanted;
  if (match[2] === scriptName) return jsonc;
  return jsonc.slice(0, match.index) + match[1] + scriptName + match[3] + jsonc.slice(match.index + match[0].length);
}

/** The gateway's script name in `env` ("production" = top level), as the email Worker's config names it. */
export function gatewayName(env) {
  return env === "production" ? "context-mcp" : `context-mcp-${env}`;
}

/**
 * The config without its bindings to classes `gateway` does not hold yet, and those classes' names. A class missing
 * from any other Worker stays in, so Cloudflare still refuses it by name. A list that shows the gateway holding
 * nothing at all was not a good read of a live gateway, so it stops the deploy instead of dropping every binding.
 */
export function withoutNewClasses(config, namespaces, gateway) {
  const bound = config.durable_objects.bindings;
  const wanted = bound.filter((binding) => binding.script_name === gateway).map((binding) => ({ className: binding.class_name, scriptName: gateway }));
  if (wanted.length > 0 && !namespaces.some((namespace) => namespace.script === gateway)) {
    throw new Error(`the account's class list shows none for ${gateway}, so what it holds is not known; nothing deployed`);
  }
  const leftOut = new Set(missingFrom(namespaces, wanted).map((entry) => entry.className));
  const bindings = bound.filter((binding) => binding.script_name !== gateway || !leftOut.has(binding.class_name));
  return { config: { ...config, durable_objects: { ...config.durable_objects, bindings } }, leftOut: [...leftOut] };
}

function listFiles(dir) {
  return readdirSync(dir).sort().flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? listFiles(path).map((inner) => join(entry, inner)) : [entry];
  });
}

/** What a deploy uploads: not wrangler's README (it carries the build time) and not source maps. */
export function bundledFiles(paths) {
  return paths.filter((path) => !path.endsWith(".map") && path !== "README.md");
}

/**
 * One tag for what a deploy would put live: every bundled file, the config and the secrets' values. Short enough
 * for a version tag; a one-way digest, so the tag says nothing about any value.
 */
export function deployTag({ files, config, secrets }) {
  const hash = createHash("sha256");
  for (const [path, bytes] of files) hash.update(`file ${path} ${bytes.length}\n`).update(bytes);
  hash.update(`config ${canonical(config)}\n`);
  hash.update(`secrets ${canonical(secrets)}\n`);
  return `ws-${hash.digest("hex").slice(0, 20)}`;
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** The tag of the version the Worker is serving, or null when the Worker does not exist yet. */
export async function liveTag({ token, account, script, fetchImpl = fetch }) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${script}`;
  const headers = { authorization: `Bearer ${token}` };
  const deployments = await fetchImpl(`${base}/deployments`, { headers });
  if (deployments.status === 404) return null;
  const body = await deployments.json().catch(() => null);
  if (!deployments.ok || body?.success !== true) throw new Error(`deployments answered ${deployments.status}`);
  const latest = body.result?.deployments?.[0];
  if (!latest) return null;
  const versions = latest.versions ?? [];
  if (versions.length !== 1) return null; // a split rollout is never "unchanged"
  const version = await fetchImpl(`${base}/versions/${versions[0].version_id}`, { headers });
  const versionBody = await version.json().catch(() => null);
  if (!version.ok || versionBody?.success !== true) throw new Error(`version answered ${version.status}`);
  const annotations = versionBody.result?.annotations ?? versionBody.result?.metadata?.annotations ?? {};
  return annotations["workers/tag"] ?? null;
}

/** The gateway's own wrangler (a devDependency of @context/mcp), which reads its config as its deploy does. */
export async function loadWrangler() {
  return import(pathToFileURL(join(ROOT, "apps/mcp/node_modules/wrangler/wrangler-dist/cli.js")).href);
}

async function readGateway(file, env) {
  const { unstable_readConfig } = await loadWrangler();
  return unstable_readConfig({ config: resolve(file), env: env === "production" ? undefined : env }, { hideWarnings: true });
}

function secretsFrom(specs, env) {
  const secrets = {};
  for (const spec of specs) {
    const optional = spec.startsWith("?");
    const name = optional ? spec.slice(1) : spec;
    const value = env[name];
    if (value) secrets[name] = value;
    else if (!optional) throw new Error(`secret ${name} is required and not set`);
  }
  return secrets;
}

/**
 * Puts the receiver out. It only logs, so a failure here is a warning and never stops a production deploy; if the
 * receiver has never been deployed, Cloudflare refuses the objects' config that names it, in the next step.
 */
export function deployReceiver(run = execFileSync) {
  try {
    run("pnpm", ["exec", "wrangler", "deploy", "--config", RECEIVER_CONFIG], { cwd: STORE_DIR, stdio: "inherit" });
    return true;
  } catch (error) {
    console.log(`::warning::${RECEIVER} was not deployed (exit ${error?.status ?? "unknown"}); going on with the one already live.`);
    return false;
  }
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "config") {
    const [file, env] = args;
    const config = storeConfig(await readGateway(file, env));
    writeFileSync(join(STORE_DIR, GENERATED), `${JSON.stringify(config, null, 2)}\n`);
    console.log(`Wrote ${config.name}'s config (${config.durable_objects.bindings.length} object bindings).`);
    return;
  }
  if (command === "gateway") {
    const [file, env] = args;
    const gateway = await readGateway(file, env);
    const name = storeName(gateway.name);
    writeFileSync(file, gatewayToml(readFileSync(file, "utf8"), env, name));
    console.log(`${gateway.name}'s ${BINDING} binding names ${name}.`);
    return;
  }
  if (command === "email") {
    const [file, env] = args;
    const gateway = gatewayName(env);
    const name = storeName(gateway);
    writeFileSync(file, emailJsonc(readFileSync(file, "utf8"), env, gateway, name));
    console.log(`The email Worker's ${BINDING} binding (${env}) names ${name}.`);
    return;
  }
  if (command === "deploy") {
    const [env, ...rest] = args;
    const beforeGateway = rest.includes("--before-gateway");
    const specs = rest.filter((arg) => arg !== "--before-gateway");
    let file = GENERATED;
    let config = JSON.parse(readFileSync(join(STORE_DIR, GENERATED), "utf8"));
    if (beforeGateway) {
      const namespaces = await listNamespaces({ token: process.env.CLOUDFLARE_API_TOKEN, account: process.env.CLOUDFLARE_ACCOUNT_ID });
      const ready = withoutNewClasses(config, namespaces, gatewayName(env));
      if (ready.leftOut.length > 0) {
        console.log(`${gatewayName(env)} does not have ${ready.leftOut.join(", ")} yet: left out until the gateway is deployed.`);
        config = ready.config;
        file = BEFORE_GATEWAY;
        writeFileSync(join(STORE_DIR, file), `${JSON.stringify(config, null, 2)}\n`);
      }
    }
    const secrets = secretsFrom(specs, process.env);
    if (config.tail_consumers) deployReceiver();
    const outdir = mkdtempSync(join(tmpdir(), "workspace-store-"));
    const secretsFile = join(outdir, "secrets.json");
    try {
      const bundle = join(outdir, "bundle");
      execFileSync("pnpm", ["exec", "wrangler", "deploy", "--config", file, "--dry-run", "--outdir", bundle], { cwd: STORE_DIR, stdio: ["ignore", "ignore", "inherit"] });
      const files = bundledFiles(listFiles(bundle)).map((path) => [path, readFileSync(join(bundle, path))]);
      const tag = deployTag({ files, config, secrets });
      const live = await liveTag({ token: process.env.CLOUDFLARE_API_TOKEN, account: process.env.CLOUDFLARE_ACCOUNT_ID, script: config.name });
      if (live === tag) {
        console.log(`${config.name} already serves ${tag}: nothing deployed, the workspace objects keep running.`);
        return;
      }
      console.log(`${config.name}: live ${live ?? "none"}, this commit ${tag}; deploying (${env}).`);
      writeFileSync(secretsFile, JSON.stringify(secrets), { mode: 0o600 });
      execFileSync("pnpm", ["exec", "wrangler", "deploy", "--config", file, "--secrets-file", secretsFile, "--tag", tag, "--message", `${process.env.GITHUB_SHA ?? "local"}`], { cwd: STORE_DIR, stdio: "inherit" });
    } finally {
      rmSync(outdir, { recursive: true, force: true });
      rmSync(join(STORE_DIR, BEFORE_GATEWAY), { force: true });
    }
    return;
  }
  console.error("usage: workspace-store-worker.mjs config|gateway <wrangler.toml> <env|production> | email <wrangler.jsonc> <env|production> | deploy <env|production> [--before-gateway] [SECRET ...]");
  process.exit(2);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
