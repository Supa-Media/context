#!/usr/bin/env node
/**
 * Starts one workflow in Supa-Media/tex and waits for it to finish, without letting GitHub's API rate limit fail the
 * preview that waits on it.
 *
 * Why (Hermes t_g0bi, 2026-12-09): the preview's Tex step ran `gh workflow run`, found the run with up to twenty
 * `gh run list` calls three seconds apart, then `gh run watch --interval 10`, which reads the run and its jobs every
 * ten seconds. TEX_DISPATCH_TOKEN belongs to the account every agent acts as, so its 5,000 calls an hour are shared
 * with them all; with six to twelve previews in flight that ran out, and `gh run watch` exited 1 on the 403, so the
 * preview read as failed (context#652, #653, #656, #658 from 8:20 PM ET). A throttled deploy must not read as a red
 * preview.
 *
 * So this:
 *   - reads with conditional requests (`If-None-Match` on the last ETag). A 304 does not count against the primary
 *     rate limit, so a run that has not changed costs nothing to watch;
 *   - reads one thing per tick (the run, not its jobs), every 20 seconds;
 *   - on a rate-limit answer (403 or 429 with no calls left, `retry-after`, or "rate limit" in the message), waits
 *     until the limit resets instead of failing, as long as the deadline allows;
 *   - exits 75 ("pending") when the deadline passes while GitHub is throttling it or the run is still going, and 1
 *     only when Tex's run itself concluded other than success, or never started while GitHub answered normally.
 *
 *   node scripts/tex-run.mjs --workflow FILE --key KEY [--input name=value ...] [--timeout-ms N] [--interval-ms N]
 *
 *   node scripts/tex-run.mjs --stop --workflow FILE --key KEY [--timeout-ms N]
 *
 * `--stop` cancels the run KEY names, if it is still going, and waits for it to end: a preview that was cancelled or
 * failed must not leave Tex's deploy adding Durable Objects after it gave up its place (scripts/preview-room.mjs).
 *
 * The run is found by KEY at the end of its title ("… (KEY)"), as Tex's workflows name their runs. Prints the run id
 * on stdout's last line as `run_id=<id>` when it finished successfully. GH_TOKEN is read from the environment and
 * sent only to api.github.com; it is never printed.
 */

import { pathToFileURL } from "node:url";

export const PENDING = 75;
const REPO = "Supa-Media/tex";
const API = "https://api.github.com";

/** True when a response is GitHub saying "slow down", not "no". */
export function isRateLimited(status, headers, message = "") {
  if (status !== 403 && status !== 429) return false;
  if (status === 429) return true;
  if (headers.get("x-ratelimit-remaining") === "0") return true;
  if (headers.get("retry-after")) return true;
  return /rate limit/i.test(message);
}

/** Milliseconds to wait after a rate-limit answer: retry-after, else until the reset, else a minute. */
export function rateLimitWaitMs(headers, now = Date.now()) {
  const after = Number(headers.get("retry-after"));
  if (Number.isFinite(after) && after > 0) return after * 1000;
  const reset = Number(headers.get("x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset > 0) return Math.max(1000, reset * 1000 - now + 1000);
  return 60_000;
}

export function parseArgs(argv) {
  const opts = { workflow: "", key: "", inputs: {}, timeoutMs: 12 * 60_000, intervalMs: 20_000, findMs: 3 * 60_000, stop: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--stop") {
      opts.stop = true;
      continue;
    }
    const [flag, value] = [argv[i], argv[i + 1]];
    if (flag === "--workflow") opts.workflow = value;
    else if (flag === "--key") opts.key = value;
    else if (flag === "--input") {
      const at = value.indexOf("=");
      if (at < 1) throw new Error(`--input wants name=value`);
      opts.inputs[value.slice(0, at)] = value.slice(at + 1);
    } else if (flag === "--timeout-ms") opts.timeoutMs = Number(value);
    else if (flag === "--interval-ms") opts.intervalMs = Number(value);
    else if (flag === "--find-ms") opts.findMs = Number(value);
    else throw new Error(`unknown flag ${flag}`);
    i += 1;
  }
  if (!/^[\w.-]+\.ya?ml$/.test(opts.workflow)) throw new Error("--workflow names a workflow file in Supa-Media/tex");
  if (!opts.key) throw new Error("--key is required");
  return opts;
}

/**
 * One client over fetch that remembers ETags, sends conditional reads and turns a rate limit into a wait.
 * `deps` lets tests swap fetch, the clock and sleep.
 */
export function client({ token, fetch = globalThis.fetch, now = Date.now, sleep, deadline, log = console.error }) {
  const etags = new Map();
  const bodies = new Map();
  /** { ok, status, body } | { pending: true } when the deadline passed while throttled. */
  async function call(method, path, payload) {
    for (;;) {
      const headers = { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "x-github-api-version": "2022-11-28" };
      if (method === "GET" && etags.has(path)) headers["if-none-match"] = etags.get(path);
      let res;
      try {
        res = await fetch(`${API}${path}`, { method, headers, body: payload ? JSON.stringify(payload) : undefined });
      } catch (error) {
        log(`GitHub did not answer (${error.message}); trying again.`);
        if (now() + 10_000 > deadline) return { pending: true };
        await sleep(10_000);
        continue;
      }
      if (res.status === 304) return { ok: true, status: 304, body: bodies.get(path) };
      const text = await res.text();
      let body = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      if (isRateLimited(res.status, res.headers, body?.message ?? text)) {
        const wait = rateLimitWaitMs(res.headers, now());
        if (now() + wait > deadline) {
          log(`GitHub's API rate limit is spent and resets after this step's deadline; reporting pending.`);
          return { pending: true };
        }
        log(`GitHub's API rate limit is spent; waiting ${Math.ceil(wait / 1000)}s for it to reset.`);
        await sleep(wait);
        continue;
      }
      if (res.status >= 500) {
        log(`GitHub answered ${res.status}; trying again.`);
        if (now() + 10_000 > deadline) return { pending: true };
        await sleep(10_000);
        continue;
      }
      if (method === "GET" && res.ok) {
        const etag = res.headers.get("etag");
        if (etag) {
          etags.set(path, etag);
          bodies.set(path, body);
        }
      }
      return { ok: res.ok, status: res.status, body };
    }
  }
  return { call };
}

/** 0 when Tex's run succeeded, 1 when it failed or never started, PENDING when GitHub kept us from knowing. */
export async function run(opts, { token, fetch, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.error, out = console.log } = {}) {
  const deadline = now() + opts.timeoutMs;
  const gh = client({ token, fetch, now, sleep, deadline, log });
  const since = new Date(now() - 60_000).toISOString().slice(0, 19) + "Z";

  const dispatched = await gh.call("POST", `/repos/${REPO}/actions/workflows/${opts.workflow}/dispatches`, { ref: "main", inputs: opts.inputs });
  if (dispatched.pending) return PENDING;
  if (!dispatched.ok) {
    log(`Supa-Media/tex refused to start ${opts.workflow} (HTTP ${dispatched.status}).`);
    return 1;
  }

  const suffix = `(${opts.key})`;
  const list = `/repos/${REPO}/actions/workflows/${opts.workflow}/runs?event=workflow_dispatch&created=%3E%3D${since}&per_page=30`;
  const findBy = Math.min(deadline, now() + opts.findMs);
  let runId = null;
  for (;;) {
    const found = await gh.call("GET", list);
    if (found.pending) return PENDING;
    if (found.ok) {
      const hit = (found.body?.workflow_runs ?? []).find((r) => String(r.display_title ?? "").endsWith(suffix));
      if (hit) {
        runId = hit.id;
        break;
      }
    }
    if (now() + 5000 > findBy) {
      if (findBy === deadline) return PENDING;
      log(`Supa-Media/tex's ${opts.workflow} run for key ${opts.key} did not start.`);
      return 1;
    }
    await sleep(5000);
  }

  log(`Watching Supa-Media/tex run ${runId}.`);
  for (;;) {
    const got = await gh.call("GET", `/repos/${REPO}/actions/runs/${runId}?exclude_pull_requests=true`);
    if (got.pending) return PENDING;
    if (got.ok && got.body?.status === "completed") {
      if (got.body.conclusion === "success") {
        out(`run_id=${runId}`);
        return 0;
      }
      log(`Supa-Media/tex run ${runId} ended ${got.body.conclusion}; its log says why.`);
      return 1;
    }
    if (now() + opts.intervalMs > deadline) {
      log(`Supa-Media/tex run ${runId} is still going at this step's deadline; reporting pending.`);
      return PENDING;
    }
    await sleep(opts.intervalMs);
  }
}

/** 0 when no run for the key is going any more, PENDING when GitHub kept us from knowing. */
export async function stop(opts, { token, fetch, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.error } = {}) {
  const deadline = now() + opts.timeoutMs;
  const gh = client({ token, fetch, now, sleep, deadline, log });
  const since = new Date(now() - 60 * 60_000).toISOString().slice(0, 19) + "Z";
  const list = `/repos/${REPO}/actions/workflows/${opts.workflow}/runs?event=workflow_dispatch&created=%3E%3D${since}&per_page=100`;
  // A run asked for a moment before the cancel can take a few seconds to be listed.
  const findBy = Math.min(deadline, now() + 30_000);
  let asked = false;
  for (;;) {
    const found = await gh.call("GET", list);
    if (found.pending) return PENDING;
    const hit = found.ok ? (found.body?.workflow_runs ?? []).find((r) => String(r.display_title ?? "").endsWith(`(${opts.key})`)) : null;
    if (hit?.status === "completed") return 0;
    if (hit && !asked) {
      log(`Stopping Supa-Media/tex run ${hit.id}.`);
      const cancelled = await gh.call("POST", `/repos/${REPO}/actions/runs/${hit.id}/cancel`);
      if (cancelled.pending) return PENDING;
      asked = cancelled.ok;
    }
    if (found.ok && !hit && now() + 5000 > findBy) return 0;
    if (now() + 5000 > deadline) return PENDING;
    await sleep(5000);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const token = process.env.GH_TOKEN ?? "";
  if (!token) {
    console.error("GH_TOKEN is not set.");
    process.exit(1);
  }
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  process.exit(await (opts.stop ? stop : run)(opts, { token }));
}
