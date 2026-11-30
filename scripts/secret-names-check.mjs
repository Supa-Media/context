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
 * Missing names fail the run when a workflow reads them and the allowlist does
 * not call them optional, or when the allowlist requires them for an
 * environment that lacks them. Optional names that are absent everywhere are
 * listed as a notice. Needs GH_TOKEN able to list secrets (repository admin
 * or `secrets: read`); without it the run says so and fails, which is itself
 * the finding.
 */

import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { secretsReadByWorkflows } from "./check-secrets-allowlist.mjs";
import { ENVIRONMENTS, loadAllowlist, secretAllowlistFor } from "./secrets-sync-plan.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Names GitHub provides itself, never stored. */
const BUILT_IN = new Set(["GITHUB_TOKEN"]);

/**
 * The gaps, from names alone.
 * `held` is { repo: Set, environments: { [env]: Set } }.
 */
export function secretGaps({ reads, allowlist, held, environments = ENVIRONMENTS }) {
  const optional = new Set(allowlist.optional ?? []);
  const anywhere = new Set([...held.repo, ...environments.flatMap((env) => [...(held.environments[env] ?? [])])]);
  const missing = [];
  const notices = [];
  for (const [name, files] of [...reads].sort(([a], [b]) => a.localeCompare(b))) {
    if (BUILT_IN.has(name) || anywhere.has(name)) continue;
    const entry = { name, readBy: [...files].sort() };
    if (optional.has(name)) notices.push(entry);
    else missing.push(entry);
  }
  const requiredMissing = [];
  for (const env of environments) {
    const has = (name) => held.repo.has(name) || (held.environments[env]?.has(name) ?? false);
    for (const name of secretAllowlistFor(allowlist, env).required) {
      if (!has(name)) requiredMissing.push({ env, name });
    }
  }
  return { missing, requiredMissing, notices };
}

async function names(path, token) {
  const out = new Set();
  for (let page = 1; page < 20; page++) {
    const response = await fetch(`https://api.github.com/${path}?per_page=100&page=${page}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
    });
    if (response.status === 404 && path.includes("/environments/")) return out;
    if (!response.ok) throw new Error(`GitHub answered ${response.status} listing secret names at ${path}`);
    const body = await response.json();
    for (const secret of body.secrets ?? []) out.add(secret.name);
    if ((body.secrets ?? []).length < 100) return out;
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
  try {
    held = { repo: await names(`repos/${repo}/actions/secrets`, token), environments: {} };
    for (const env of ENVIRONMENTS) held.environments[env] = await names(`repos/${repo}/environments/${env}/secrets`, token);
  } catch (error) {
    console.log(`::error::${error.message}. GH_ADMIN_TOKEN may not cover this repository yet.`);
    process.exit(1);
  }
  const { missing, requiredMissing, notices } = secretGaps({
    reads: secretsReadByWorkflows(join(ROOT, ".github/workflows")),
    allowlist: loadAllowlist(),
    held,
  });
  for (const { name, readBy } of notices) console.log(`::notice::Optional secret ${name} is not set anywhere (read by ${readBy.join(", ")}).`);
  for (const { name, readBy } of missing) console.log(`::error::Secret ${name} is not set anywhere; read by ${readBy.join(", ")}.`);
  for (const { env, name } of requiredMissing) console.log(`::error::Required secret ${name} is missing from the ${env} environment.`);
  if (missing.length + requiredMissing.length > 0) process.exit(1);
  console.log(`OK: every secret the workflows read is held (${held.repo.size} at repository level).`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
