#!/usr/bin/env node
/**
 * Delete what a closed pull request's preview left behind, and sweep for any
 * preview whose pull request is no longer open.
 *
 *   node packages/sandbox/src/cleanup.mjs delete <N> [--unless-deploying]   one pull request's preview
 *   node packages/sandbox/src/cleanup.mjs sweep       every closed one, and a count
 *
 * A closed pull request whose preview deploy is still running is left to that
 * run: its last step deletes the preview when the run ends, so deleting it
 * mid-deploy would only break the run. With `--unless-deploying` (the branch
 * delete path) and in the sweep, such a pull request is skipped. The daily
 * sweep is the backstop if that run never reaches its last step. A plain
 * `delete` (manual dispatch, the deploy run's own last step) always deletes.
 *
 * A preview is four Workers on workers.dev (`context-router-pr<N>`,
 * `context-agent-pr<N>`, `context-mcp-pr<N>`, `context-emulators-pr<N>`), three Workflows (`group-turn-pr<N>`,
 * `job-run-pr<N>`, `tex-helper-run-pr<N>`), and storage its Convex deployment created, named with the
 * prefix `pr<N>-`: R2 buckets, D1 databases and Vectorize indexes, plus one
 * bucket-scoped R2 token per bucket (`Context — pr<N>-ctx-<id>`) and the Convex
 * preview deployment `pr<N>` itself. Buckets are emptied before they are
 * deleted, and every delete ends with a check that nothing of the preview is
 * left (packages/sandbox/src/teardown.mjs); a leftover fails the run.
 *
 * A preview's tokens are revoked before its buckets are emptied, and the sweep
 * gives each preview a limited time to empty them (SWEEP_EMPTY_MS), so one large
 * preview cannot keep the ones after it from being reached. A bucket left over
 * that time is a warning, not a failure: the next sweep carries on with it.
 *
 * The matching is exact. `pr1` never matches `pr12`: a name counts only when
 * it starts with `pr<N>-` or ends with `-pr<N>` and the number is complete.
 *
 * Environment: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID (the gateway's
 * account: Workers and Workflows), MANAGED_R2_ACCOUNT_ID (the customer-data
 * account: buckets, D1 and Vectorize, when it differs), PREVIEW_R2_API_TOKEN
 * (the token that minted the scoped tokens, so it can list and revoke them;
 * CLOUDFLARE_API_TOKEN when unset), CONVEX_DEPLOY_KEY (the preview deploy key,
 * to delete the Convex preview), GITHUB_REPOSITORY and GH_TOKEN (the sweep, and `delete --unless-deploying`). Tests: `node --test packages/sandbox/src/cleanup.test.mjs`.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { findConvexPreview, previewKeyProject, deleteConvexPreview, emptyAndDeleteBucket, keyCountLine, listAccountTokens, previewTokenOf, revokePreviewTokens, verifyGone } from "./teardown.mjs";
import { deleteRunnerPreview } from "../../../scripts/lib/previewRunnerTeardown.mjs";

// The optional -preview suffix is the stray Worker name left by the secret bug (see deploy-preview.yml).
const PREVIEW_WORKER = /^context-(mcp|agent|router|emulators)-pr([1-9][0-9]{0,6})(?:-preview)?$/;
const RESOURCE_PREFIX = /^pr([1-9][0-9]{0,6})-/;
// The texting Worker no longer makes these (deleted 2026-11-22); kept so previews deployed before then are cleaned up.
export const PREVIEW_WORKFLOWS = ["group-turn", "job-run", "tex-helper-run"];
const WORKFLOW_PREVIEW = /^(group-turn|job-run|tex-helper-run)-pr([1-9][0-9]{0,6})$/;
/** Pages read from a paginated list before the sweep gives up rather than guess. */
const MAX_PAGES = 100;
const PAGE_SIZE = 100;
/** How long the sweep empties one preview's buckets before moving to the next. */
export const SWEEP_EMPTY_MS = 5 * 60_000;
/** Each Worker's checkout, where its own wrangler is installed. */
// The Tex Worker is deployed from Supa-Media/tex; it is deleted from the gateway's folder, by name.
export const WORKER_DIRS = { router: "infra/router", agent: "apps/mcp", mcp: "apps/mcp", emulators: "packages/emulators", runner: "infra/bot-runner", standin: "infra/preview-standin" };
/** Deleted in this order: a Worker bound by another goes after it. */
const DELETE_ORDER = ["router", "agent", "mcp", "emulators"];
const API = "https://api.cloudflare.com/client/v4";

/** Whether a name is one of pull request `n`'s resources, by exact prefix or suffix. */
export function isPreviewResource(name, n) {
  const number = String(n);
  if (!/^[1-9][0-9]{0,6}$/.test(number) || typeof name !== "string") return false;
  const tag = `pr${number}`;
  const prefixed = name.startsWith(`${tag}-`) && name.length > tag.length + 1;
  const suffixed = name.endsWith(`-${tag}`) && name.length > tag.length + 1;
  return prefixed || suffixed;
}

/** The pull request number a storage resource name (`pr<N>-...`) belongs to, or null. */
export function resourcePullRequest(name) {
  const match = RESOURCE_PREFIX.exec(name);
  return match ? match[1] : null;
}

/** The pull request number of a preview Worker script (`context-<kind>-pr<N>`), or null. */
export function workerPullRequest(name) {
  const match = PREVIEW_WORKER.exec(name);
  return match ? match[2] : null;
}

/** The pull request number a preview Workflow (`group-turn-pr<N>`, `job-run-pr<N>`, `tex-helper-run-pr<N>`) belongs to, or null. */
export function workflowPullRequest(name) {
  const match = WORKFLOW_PREVIEW.exec(name);
  return match ? match[2] : null;
}

/**
 * Every item of a paginated Cloudflare list. Pages are read until one brings
 * nothing new, so a list that ignores `page` still ends. Past MAX_PAGES it
 * throws, so a truncated list is never used.
 */
async function listAll(api, path, key) {
  const out = [];
  const seen = new Set();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const separator = path.includes("?") ? "&" : "?";
    const batch = items(await api.request("GET", `${path}${separator}per_page=${PAGE_SIZE}&page=${page}`), key);
    const fresh = batch.filter((item) => {
      const id = JSON.stringify(item);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    if (fresh.length === 0) return out;
    out.push(...fresh);
  }
  throw new Error(`${path.split("?")[0]} has more than ${MAX_PAGES} pages; nothing was swept.`);
}

/**
 * The preview Worker scripts whose pull request is not open. `openPrs` is a
 * list of pull request numbers; a name that is not exactly a preview is never returned.
 */
export function orphanNames(scripts, openPrs) {
  const open = new Set(openPrs.map(String));
  return scripts.filter((name) => {
    const number = workerPullRequest(name);
    return number !== null && !open.has(number);
  });
}

/**
 * The Cloudflare client for one token. A 404 resolves to null, which callers
 * treat as already gone. Tests pass their own `api` with the same `request`.
 */
export function cloudflareApi(token, { fetchImpl = fetch, wait = sleep } = {}) {
  return { request: (method, path) => cloudflareRequest(token, method, path, { fetchImpl, wait }) };
}

/** How many times a request Cloudflare rate-limits (HTTP 429) is tried before it fails. */
export const RATE_LIMIT_ATTEMPTS = 6;
const MAX_WAIT_MS = 60_000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * How long to wait before try `attempt` (1-based) after a 429: Retry-After when
 * Cloudflare sends one (whole seconds), else 1, 2, 4, 8, 16 s; never over a minute.
 */
export function rateLimitWait(response, attempt) {
  const seconds = Number(response.headers?.get?.("retry-after"));
  const ms = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 1000 * 2 ** (attempt - 1);
  return Math.min(ms, MAX_WAIT_MS);
}

async function cloudflareRequest(token, method, path, { fetchImpl = fetch, wait = sleep } = {}) {
  let response;
  // Emptying an old preview's buckets deletes objects one by one, and R2 rate-limits that.
  // Only a 429 is tried again; every other failure throws at once, as before.
  for (let attempt = 1; ; attempt += 1) {
    response = await fetchImpl(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    if (response.status !== 429 || attempt >= RATE_LIMIT_ATTEMPTS) break;
    await wait(rateLimitWait(response, attempt));
  }
  if (response.status === 404) return null;
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.success === false) {
    const message = body.errors?.map((e) => e.message).join("; ") || `HTTP ${response.status}`;
    throw new Error(`${method} ${path.split("?")[0]} failed: ${message}`);
  }
  return body.result ?? null;
}

/** Cloudflare returns some lists as a bare array and others wrapped under a key. */
const items = (result, key) => (Array.isArray(result) ? result : (result?.[key] ?? []));

/** Every account a preview's storage may live in, once each. */
export function storageAccounts(env) {
  return [...new Set([env.CLOUDFLARE_ACCOUNT_ID, env.MANAGED_R2_ACCOUNT_ID].filter(Boolean))];
}

/** Every storage resource name in every account, as `{ kind, account, name, id }`. */
async function listStorage(api, env) {
  const cf = (method, path) => api.request(method, path);
  const out = [];
  for (const account of storageAccounts(env)) {
    for (const bucket of items(await cf("GET", `/accounts/${account}/r2/buckets?per_page=1000`), "buckets")) {
      out.push({ kind: "R2 bucket", account, name: bucket.name, id: bucket.name });
    }
    for (const db of items(await cf("GET", `/accounts/${account}/d1/database?per_page=1000`), "databases")) {
      out.push({ kind: "D1 database", account, name: db.name, id: db.uuid ?? db.id });
    }
    for (const index of items(await cf("GET", `/accounts/${account}/vectorize/v2/indexes`), "indexes")) {
      out.push({ kind: "Vectorize index", account, name: index.name, id: index.name });
    }
  }
  return out;
}

/** Remove one storage resource; a failure is reported and the caller carries on. */
async function removeStorage(api, item, log, { deadline, now }) {
  const path = { "R2 bucket": `/accounts/${item.account}/r2/buckets/${item.id}`,
    "D1 database": `/accounts/${item.account}/d1/database/${item.id}`,
    "Vectorize index": `/accounts/${item.account}/vectorize/v2/indexes/${item.id}` }[item.kind];
  try {
    if (item.kind === "R2 bucket") {
      // R2 refuses to delete a bucket that holds objects, and a preview's buckets hold its seeded notes.
      return await emptyAndDeleteBucket(api, item.account, item.id, { log, deadline, now });
    }
    await api.request("DELETE", path);
    log(`deleted ${item.kind} ${item.name}`);
  } catch (error) {
    log(`::warning::could not delete ${item.kind} ${item.name}: ${error.message}`);
  }
}

/**
 * Run wrangler from a Worker's own checkout. Errors carry stderr, so a Worker
 * that is already gone can be told apart from a real failure.
 */
export function wrangler(env, worker, args) {
  execFileSync("pnpm", ["--dir", WORKER_DIRS[worker], "exec", "wrangler", ...args], {
    env: { ...process.env, CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID: env.CLOUDFLARE_ACCOUNT_ID },
    stdio: ["ignore", "inherit", "pipe"],
    encoding: "utf8",
  });
}

/** The client that lists and revokes the scoped R2 tokens: the token that minted them, when it is a separate one. */
function tokenClient(env, api) {
  return env.PREVIEW_R2_API_TOKEN && env.PREVIEW_R2_API_TOKEN !== env.CLOUDFLARE_API_TOKEN ? cloudflareApi(env.PREVIEW_R2_API_TOKEN) : api;
}

/**
 * Delete one pull request's preview: Workers (their Durable Objects go with
 * them), Workflows, the Convex deployment, tokens, then storage, and check
 * that nothing is left. Returns the leftovers, empty when the preview is gone.
 *
 * With `emptyMs`, buckets are emptied for that long at most. One that is not
 * emptied in time is not a leftover: its name is given to `onUnfinished`.
 */
export async function deletePreview(env, n, { log = console.log, runWrangler = wrangler, api = cloudflareApi(env.CLOUDFLARE_API_TOKEN), tokenApi = tokenClient(env, api), fetchImpl = fetch, emptyMs = Infinity, now = Date.now, onUnfinished = () => {} } = {}) {
  const gone = /not found|10007|does not exist/i;
  for (const worker of DELETE_ORDER) {
    // The -preview name is where a secret command once put a Worker; delete it too.
    for (const name of [`context-${worker}-pr${n}`, `context-${worker}-pr${n}-preview`]) {
      try {
        runWrangler(env, worker, ["delete", "--name", name, "--force"]);
        log(`deleted Worker ${name}`);
      } catch (error) {
        if (!gone.test(String(error.stderr ?? error.message))) throw error;
        log(`Worker ${name} was already gone`);
      }
    }
  }
  // SUPA-432 route 2: the preview runner and its stand-in exist only on a labelled pull request. Delete them
  // too when present (and any Durable Object namespace or fallback container they left). A preview without them
  // makes no extra call, so ordinary previews and their tests are unchanged.
  const runnerNames = [`context-runner-pr${n}`, `context-standin-pr${n}`];
  const listed = await api.request("GET", `/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/scripts`);
  const scripts = Array.isArray(listed) ? listed : [];
  if (scripts.some((script) => runnerNames.includes(script?.id ?? script))) {
    await deleteRunnerPreview({ env, pr: n, api, log });
  }
  const workflowNames = new Set(PREVIEW_WORKFLOWS.map((base) => `${base}-pr${n}`));
  for (const workflow of await listAll(api, `/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workflows`, "workflows")) {
    if (!workflowNames.has(workflow.name)) continue;
    try {
      await api.request("DELETE", `/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workflows/${workflow.name}`);
      log(`deleted Workflow ${workflow.name}`);
    } catch (error) {
      log(`::warning::could not delete Workflow ${workflow.name}: ${error.message}`);
    }
  }
  // Before storage: a live deployment could provision a bucket while its buckets are being deleted.
  if (env.CONVEX_DEPLOY_KEY) {
    try {
      await deleteConvexPreview(env.CONVEX_DEPLOY_KEY, n, { fetchImpl, log });
    } catch (error) {
      log(`::warning::${error.message}`);
    }
  } else {
    log("::warning::no CONVEX_DEPLOY_KEY: the Convex preview deployment is left to Convex's own expiry.");
  }
  // Before storage: emptying can take longer than a whole run, and a closed preview's keys must not wait for it.
  try {
    await revokePreviewTokens(tokenApi, storageAccounts(env), n, { log });
  } catch (error) {
    log(`::warning::could not revoke the R2 tokens of pull request #${n}: ${error.message}`);
  }
  const deadline = now() + emptyMs;
  const unfinished = new Set();
  for (const item of (await listStorage(api, env)).filter((s) => isPreviewResource(s.name, n))) {
    const result = await removeStorage(api, item, log, { deadline, now });
    if (result?.gone === false) unfinished.add(item.name);
  }
  const found = await verifyGone(env, n, { api, tokenApi, storageAccounts, isPreviewResource, fetchImpl }).catch((error) => [`(the check itself failed: ${error.message})`]);
  const waiting = new Set([...unfinished].map((name) => `R2 bucket ${name}`));
  const left = found.filter((line) => !waiting.has(line));
  for (const name of unfinished) {
    log(`::warning::pull request #${n}: R2 bucket ${name} is not empty yet; the next sweep carries on with it.`);
    onUnfinished(name);
  }
  if (found.length === 0) log(`pull request #${n}: verified, nothing of its preview is left.`);
  for (const line of left) log(`::error::pull request #${n} left ${line}`);
  return left;
}

/**
 * Find every preview left behind, ask GitHub which pull requests are open, and
 * delete the previews of the rest. Live previews are counted.
 * A closed pull request that `deployingPullRequests` names (a Set or an array
 * of numbers, given the closed ones) is skipped: its deploy run deletes it.
 */
export async function sweep(env, { log = console.log, runWrangler = wrangler, openPullRequests, deployingPullRequests, api = cloudflareApi(env.CLOUDFLARE_API_TOKEN), tokenApi = tokenClient(env, api), fetchImpl = fetch, now = Date.now } = {}) {
  const scripts = (await listAll(api, `/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/scripts`, "result"))
    .map((script) => script.id);
  // Throws when the list is truncated or fails: nothing below runs, so nothing is deleted.
  const open = new Set(await openPullRequests());
  const storage = await listStorage(api, env);
  const storageNumbers = storage.map((item) => resourcePullRequest(item.name)).filter(Boolean);
  // A Workflow whose Worker was deleted is still a preview of its pull request.
  const workflowNumbers = (await listAll(api, `/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workflows`, "workflows"))
    .map((workflow) => workflowPullRequest(workflow.name))
    .filter(Boolean);
  // A scoped token whose bucket was deleted by an older cleanup is still its pull request's.
  const tokenNumbers = [];
  for (const [at, account] of storageAccounts(env).entries()) {
    try {
      const tokens = await listAccountTokens(tokenApi, account);
      log(keyCountLine(tokens.length, at, storageAccounts(env).length, "as the sweep starts"));
      for (const token of tokens) {
        const of = previewTokenOf(token?.name);
        if (of) tokenNumbers.push(of.pr);
      }
    } catch (error) {
      log(`::warning::could not list account tokens: ${error.message}`);
    }
  }
  const previews = new Set([...scripts.map(workerPullRequest).filter(Boolean), ...storageNumbers, ...workflowNumbers, ...tokenNumbers]);
  // Worker scripts decide by `orphanNames`; storage and Workflow names by their pattern.
  const closed = new Set([
    ...orphanNames(scripts, [...open]).map(workerPullRequest),
    ...storageNumbers,
    ...workflowNumbers,
    ...tokenNumbers,
  ].filter((n) => !open.has(n)));
  const closedSorted = [...closed].sort((a, b) => Number(a) - Number(b));
  // Asked once, before any delete. It throws when GitHub cannot say, so nothing is deleted then.
  const deploying = deployingPullRequests ? new Set([...(await deployingPullRequests(closedSorted))].map(String)) : new Set();
  const leftovers = [];
  const skipped = [];
  const unfinished = new Set();
  for (const n of closedSorted) {
    if (deploying.has(n)) {
      // The deploy run's own last step deletes this preview when the run ends.
      log(`pull request #${n} closed while its preview is still deploying; that run deletes it when it ends`);
      skipped.push(n);
      continue;
    }
    log(`pull request #${n} is not open; deleting its preview`);
    const left = await deletePreview(env, n, { log, runWrangler, api, tokenApi, fetchImpl, emptyMs: SWEEP_EMPTY_MS, now, onUnfinished: () => unfinished.add(n) });
    leftovers.push(...left.map((line) => `#${n}: ${line}`));
  }
  const active = [...previews].filter((n) => open.has(n));
  const live = active.length;
  log("Live preview numbers: " + active.join(","));
  // The account's real limit is its Durable Object namespaces, counted by namespaces.mjs after the sweep.
  const later = unfinished.size > 0 ? `; ${unfinished.size} left for the next sweep` : "";
  log(`${live} live preview(s); ${closed.size - skipped.length - unfinished.size} closed preview(s) cleaned up${later}.`);
  return { live, closed: [...closed], leftovers, skipped, unfinished: [...unfinished] };
}

/**
 * Which of the closed pull requests `numbers` still has a preview deploy running.
 * Each one's branch is read from GitHub, then that branch's preview-build and deploy-preview runs:
 * a run that is not completed means the number is deploying. Runs are read once
 * per branch. A pull request GitHub answers 404 for is gone, so not deploying.
 * Otherwise fails closed: any other failed or malformed reply throws, and the
 * caller must then delete nothing.
 */
export async function deployingPullRequests(token, repo, numbers, { fetchImpl = fetch } = {}) {
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  const runsByBranch = new Map();
  const deploying = new Set();
  for (const n of numbers.map(String)) {
    // A pull request GitHub no longer has (deleted, or the number was never one) has no run to wait for.
    const pr = await githubJson(fetchImpl, `https://api.github.com/repos/${repo}/pulls/${n}`, headers, `pull request #${n}`, { missingOk: true });
    if (pr === MISSING) continue;
    const ref = pr?.head?.ref;
    if (typeof ref !== "string" || ref === "") throw new Error(`Could not read the branch of pull request #${n}.`);
    if (!runsByBranch.has(ref)) {
      // The keyless build runs on the branch; the deploy it starts runs from main (workflow_run), so GitHub
      // files it under main and the branch is only in its title, "Preview: <branch> <sha>".
      const builds = await githubJson(fetchImpl, `https://api.github.com/repos/${repo}/actions/workflows/preview-build.yml/runs?branch=${encodeURIComponent(ref)}&per_page=20`, headers, `the build runs of pull request #${n}`);
      const deploys = await githubJson(fetchImpl, `https://api.github.com/repos/${repo}/actions/workflows/deploy-preview.yml/runs?event=workflow_run&per_page=100`, headers, `the deploy runs of pull request #${n}`);
      if (!Array.isArray(builds?.workflow_runs) || !Array.isArray(deploys?.workflow_runs)) throw new Error(`Could not read the deploy runs of pull request #${n} (not a list).`);
      const mine = deploys.workflow_runs.filter((run) => typeof run?.display_title === "string" && run.display_title.startsWith(`Preview: ${ref} `));
      runsByBranch.set(ref, [...builds.workflow_runs, ...mine]);
    }
    if (runsByBranch.get(ref).some((run) => run?.status !== "completed")) deploying.add(n);
  }
  return deploying;
}

const MISSING = Symbol("missing");

/**
 * One GitHub GET, parsed. Any status other than ok throws, naming what was asked for;
 * with `missingOk`, a 404 alone returns MISSING instead.
 */
async function githubJson(fetchImpl, url, headers, what, { missingOk = false } = {}) {
  const response = await fetchImpl(url, { headers });
  if (missingOk && response.status === 404) return MISSING;
  if (!response.ok) throw new Error(`Could not read ${what} (HTTP ${response.status}).`);
  return response.json();
}

/**
 * Every open pull request number, read page by page until a short page. Any
 * failure or a page that is not a list throws: a partial list would make live
 * previews look closed.
 */
export async function openPullRequestNumbers(token, repo, { fetchImpl = fetch } = {}) {
  const numbers = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = await fetchImpl(
      `https://api.github.com/repos/${repo}/pulls?state=open&per_page=${PAGE_SIZE}&page=${page}`,
      {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
      },
    );
    if (!response.ok) throw new Error(`Could not list open pull requests (HTTP ${response.status}, page ${page}).`);
    const batch = await response.json();
    if (!Array.isArray(batch)) throw new Error(`Could not list open pull requests (page ${page} is not a list).`);
    for (const pr of batch) numbers.push(String(pr.number));
    if (batch.length < PAGE_SIZE) return numbers;
  }
  throw new Error(`Open pull requests have more than ${MAX_PAGES} pages; nothing was swept.`);
}

/** Validate every target before starting any deletion. No ranges, wildcards or implicit sweep. */
export function batchNumbers(value) {
  const numbers = (value ?? "").split(",");
  if (numbers.length > 101 || numbers.some((n) => !/^[1-9][0-9]{0,6}$/.test(n)) || new Set(numbers).size !== numbers.length) {
    throw new Error("Expected up to 101 distinct comma-separated pull request numbers");
  }
  return numbers;
}

async function main(argv) {
  const env = process.env;
  const [command, value, flag] = argv;
  if (command === "retire-convex") {
    if (batchNumbers(value).length !== 1) throw new Error("Expected one preview number");
    await deleteConvexPreview(env.CONVEX_DEPLOY_KEY, value);
    if (await findConvexPreview(env.CONVEX_DEPLOY_KEY, "pr" + value)) throw new Error("Convex preview still present: " + value);
    return;
  }
  if (command === "batch-numbers") {
    if (!previewKeyProject(env.CONVEX_DEPLOY_KEY)) throw new Error("Batch cleanup requires the preview deploy key");
    console.log(batchNumbers(value).join("\n"));
    return;
  }
  if (command === "delete") {
    const usage = "usage: cleanup.mjs delete <pull request number> [--unless-deploying]";
    if (!/^[1-9][0-9]{0,6}$/.test(value ?? "")) throw new Error(usage);
    // An unknown flag is refused rather than ignored: a typo must not turn a guarded delete into an unguarded one.
    if (flag !== undefined && flag !== "--unless-deploying") throw new Error(usage);
    if (flag === "--unless-deploying") {
      const repo = env.GITHUB_REPOSITORY;
      if (!repo) throw new Error("delete --unless-deploying needs GITHUB_REPOSITORY");
      // Throws when GitHub cannot say, so the preview is kept rather than deleted on a guess.
      if ((await deployingPullRequests(env.GH_TOKEN, repo, [value])).has(value)) {
        console.log(`pull request #${value} closed while its preview is still deploying; that run deletes it when it ends`);
        return;
      }
    }
    const left = await deletePreview(env, value);
    if (left.length > 0) process.exitCode = 1;
    return;
  }
  if (command === "sweep") {
    const repo = env.GITHUB_REPOSITORY;
    if (!repo) throw new Error("sweep needs GITHUB_REPOSITORY");
    const { leftovers } = await sweep(env, {
      openPullRequests: () => openPullRequestNumbers(env.GH_TOKEN, repo),
      deployingPullRequests: (numbers) => deployingPullRequests(env.GH_TOKEN, repo, numbers),
    });
    if (leftovers.length > 0) process.exitCode = 1;
    return;
  }
  throw new Error(`unknown command "${command}" (delete <N> | sweep)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
