#!/usr/bin/env node
/**
 * Does this repository hold every secret its workflows read? (2026-11-30)
 *
 * The move to a new public repository on 2026-11-30 carried the workflows
 * over but not every secret, and nothing said so until a deploy or a Lab run
 * broke. This compares, by name only, what the workflows read
 * (`secrets.NAME`, `check-secrets-allowlist.mjs`) and what the allowlist
 * requires per environment with what GitHub holds at repository level and in
 * each environment. No value is ever read: GitHub's API lists names only.
 *
 * Missing names fail the run when a workflow reads them and nothing calls them
 * optional, or when the allowlist requires them for an environment that lacks
 * them. Optional means the allowlist's `optional` or `variables.optional`, or
 * a `?NAME` / `!NAME` the workflow hands `worker-secrets.mjs`; those absent
 * everywhere are listed as a notice. A name every workflow reads only as
 * `vars.NAME || secrets.NAME` is held when it is a variable (2026-12-05: the
 * check counted those as missing secrets and was red every day from Dec 2). Needs GH_TOKEN able to list secrets (repository admin
 * or `secrets: read`); without it the run says so and fails, which is itself
 * the finding.
 */

import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readdirSync, readFileSync } from "node:fs";
import { secretReadsWithoutVarFirst, secretsReadByWorkflows, withoutYamlComments } from "./check-secrets-allowlist.mjs";
import { ENVIRONMENTS, loadAllowlist, secretAllowlistFor, variablesFor } from "./secrets-sync-plan.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Names GitHub provides itself, never stored. */
const BUILT_IN = new Set(["GITHUB_TOKEN"]);

/**
 * What the workflow sources say about the names they read: which are read only
 * as the `vars.NAME || secrets.NAME` fallback, and which a `worker-secrets.mjs`
 * call marks optional (`?NAME`, `!NAME`). `sources` is [[file, text]].
 */
export function workflowFacts(sources, reads) {
  const fallbackOnly = new Set();
  for (const [name, files] of reads) {
    const direct = sources
      .filter(([file]) => files.has(file))
      .reduce((sum, [, text]) => sum + secretReadsWithoutVarFirst(text, name), 0);
    if (direct === 0) fallbackOnly.add(name);
  }
  const workerOptional = new Set();
  for (const [, text] of sources) {
    for (const line of text.split("\n").filter((l) => l.includes("worker-secrets.mjs"))) {
      for (const match of line.matchAll(/['"\s][?!]([A-Z][A-Z0-9_]*)\b/g)) workerOptional.add(match[1]);
    }
  }
  return { fallbackOnly, workerOptional };
}

function heldIn(held, env) {
  return (name) => held.repo.has(name) || (held.environments[env]?.has(name) ?? false);
}

/**
 * The gaps, from names alone.
 * `held` and `heldVars` are { repo: Set, environments: { [env]: Set } }.
 */
export function secretGaps({
  reads,
  allowlist,
  held,
  heldVars = { repo: new Set(), environments: {} },
  facts = { fallbackOnly: new Set(), workerOptional: new Set() },
  environments = ENVIRONMENTS,
}) {
  const optional = new Set([...(allowlist.optional ?? []), ...(allowlist.variables?.optional ?? []), ...facts.workerOptional]);
  const everywhere = (h) => new Set([...h.repo, ...environments.flatMap((env) => [...(h.environments[env] ?? [])])]);
  const anySecret = everywhere(held);
  const anyVar = everywhere(heldVars);
  const missing = [];
  const notices = [];
  for (const [name, files] of [...reads].sort(([a], [b]) => a.localeCompare(b))) {
    if (BUILT_IN.has(name) || anySecret.has(name)) continue;
    if (facts.fallbackOnly.has(name) && anyVar.has(name)) continue;
    const entry = { name, readBy: [...files].sort() };
    if (optional.has(name)) notices.push(entry);
    else missing.push(entry);
  }
  const requiredMissing = [];
  for (const env of environments) {
    const hasSecret = heldIn(held, env);
    const hasVar = heldIn(heldVars, env);
    for (const name of secretAllowlistFor(allowlist, env, { handSet: true }).required) {
      if (!hasSecret(name)) requiredMissing.push({ env, name });
    }
    for (const { name, required } of variablesFor(allowlist, env)) {
      if (required && !hasVar(name) && !hasSecret(name)) requiredMissing.push({ env, name, variable: true });
    }
  }
  return { missing, requiredMissing, notices };
}

async function names(path, token, key = "secrets") {
  const out = new Set();
  for (let page = 1; page < 20; page++) {
    const response = await fetch(`https://api.github.com/${path}?per_page=100&page=${page}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
    });
    if (response.status === 404 && path.includes("/environments/")) return out;
    if (!response.ok) throw new Error(`GitHub answered ${response.status} listing ${key} names at ${path}`);
    const body = await response.json();
    for (const item of body[key] ?? []) out.add(item.name);
    if ((body[key] ?? []).length < 100) return out;
  }
  return out;
}

async function main() {
  const token = process.env.GH_TOKEN ?? "";
  const repo = process.env.GITHUB_REPOSITORY ?? "";
  if (token === "") {
    console.log("::error::GH_TOKEN is empty: set GH_ADMIN_TOKEN on this repository (it must be able to list secrets).");
    process.exit(1);
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    console.log("::error::GITHUB_REPOSITORY is not owner/name.");
    process.exit(1);
  }
  let held;
  let heldVars;
  try {
    held = { repo: await names(`repos/${repo}/actions/secrets`, token), environments: {} };
    heldVars = { repo: await names(`repos/${repo}/actions/variables`, token, "variables"), environments: {} };
    for (const env of ENVIRONMENTS) {
      held.environments[env] = await names(`repos/${repo}/environments/${env}/secrets`, token);
      heldVars.environments[env] = await names(`repos/${repo}/environments/${env}/variables`, token, "variables");
    }
  } catch (error) {
    console.log(`::error::${error.message}. GH_ADMIN_TOKEN may not cover this repository yet.`);
    process.exit(1);
  }
  const dir = join(ROOT, ".github/workflows");
  const reads = secretsReadByWorkflows(dir);
  const sources = readdirSync(dir)
    .filter((file) => file.endsWith(".yml") || file.endsWith(".yaml"))
    .map((file) => [file, withoutYamlComments(readFileSync(join(dir, file), "utf8"))]);
  const { missing, requiredMissing, notices } = secretGaps({
    reads,
    allowlist: loadAllowlist(),
    held,
    heldVars,
    facts: workflowFacts(sources, reads),
  });
  for (const { name, readBy } of notices) console.log(`::notice::Optional secret ${name} is not set anywhere (read by ${readBy.join(", ")}).`);
  for (const { name, readBy } of missing) console.log(`::error::Secret ${name} is not set anywhere; read by ${readBy.join(", ")}.`);
  for (const { env, name, variable } of requiredMissing) {
    console.log(`::error::Required ${variable ? "variable" : "secret"} ${name} is missing from the ${env} environment.`);
  }
  if (missing.length + requiredMissing.length > 0) process.exit(1);
  console.log(`OK: every secret the workflows read is held (${held.repo.size} secrets and ${heldVars.repo.size} variables at repository level).`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
