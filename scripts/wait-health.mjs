#!/usr/bin/env node
/**
 * Waits until a Worker's `GET /health` says it is up, and, when asked, that it serves a given commit and a
 * tex-contract version in range. The deploy order between this repository and Supa-Media/tex is held by these
 * waits (docs/deploy-order.md):
 *
 *   - after the gateway deploys, its `/health` must name the commit just deployed, so nothing that follows it (the
 *     router, the OTA update, Tex's preview deploy) runs against the old version;
 *   - before the gateway deploys, the live Tex Worker's `/health` names the contract version Tex was built against,
 *     and the gateway about to go out must serve at least that version (`--max-contract`), so a rollback here never
 *     strands Tex on doors the gateway no longer has. A revert here still counts up to a newer version, so the
 *     versions it went back from are named too (`--not-contract`, `scripts/tex-contract.mjs --taken-back`).
 *
 *   node scripts/wait-health.mjs <url | workers.dev:SCRIPT> [--name LABEL] [--commit SHA] [--min-contract V] [--max-contract V]
 *                                [--not-contract V,V] [--timeout-ms N] [--interval-ms N] [--soft]
 *
 * `workers.dev:SCRIPT` asks Cloudflare for the account's workers.dev subdomain (CLOUDFLARE_API_TOKEN and
 * CLOUDFLARE_ACCOUNT_ID) and waits on https://SCRIPT.<subdomain>.workers.dev/health, for a Worker with no hostname of
 * its own here (Tex's, on staging and production).
 *
 * `--soft` turns a Worker that is down or unreachable into a warning and exit 0: for a check on the other repository's
 * Worker, whose outage must never stop this repository deploying. A Worker that answers with a contract out of range
 * still fails: that is the conflict the check is for. Prints the label, never the URL (a preview URL names the
 * account's workers.dev subdomain). No credential is sent; every `/health` here is public and says only booleans,
 * a commit and a version.
 */

import { pathToFileURL } from "node:url";

/** -1, 0 or 1, comparing dotted numeric versions ("0.4.0"); a pre-release or build suffix is ignored. */
export function compareVersions(a, b) {
  const parts = (v) => String(v).split(/[-+]/)[0].split(".").map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

const VERSION = /^\d+(\.\d+)*([-+].*)?$/;

/** Why `/health`'s answer is not yet what is wanted, or null when it is. */
export function judge(status, body, want = {}) {
  if (status !== 200) return `answered ${status}`;
  if (body === null || typeof body !== "object" || body.ok !== true) return "answered 200 without ok: true";
  if (want.commit && body.commit !== want.commit) return `serves commit ${String(body.commit ?? "none").slice(0, 12)}, not ${want.commit.slice(0, 12)}`;
  if (want.minContract || want.maxContract || want.notContract?.length) {
    if (typeof body.contract !== "string" || !VERSION.test(body.contract)) return "names no tex-contract version";
    if (want.minContract && compareVersions(body.contract, want.minContract) < 0) return `serves tex-contract ${body.contract}, older than ${want.minContract}`;
    if (want.maxContract && compareVersions(body.contract, want.maxContract) > 0) return `was built against tex-contract ${body.contract}, newer than ${want.maxContract}`;
    if (want.notContract?.includes(body.contract)) return `was built against tex-contract ${body.contract}, which this commit takes back`;
  }
  return null;
}

export function parseArgs(argv) {
  const [url, ...rest] = argv;
  const opts = { url, name: "the Worker", timeoutMs: 10 * 60_000, intervalMs: 10_000, soft: false };
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    const value = rest[i + 1];
    if (flag === "--soft") opts.soft = true;
    else if (flag === "--name") (opts.name = value), (i += 1);
    else if (flag === "--commit") (opts.commit = value), (i += 1);
    else if (flag === "--min-contract") (opts.minContract = value), (i += 1);
    else if (flag === "--max-contract") (opts.maxContract = value), (i += 1);
    else if (flag === "--not-contract") (opts.notContract = String(value).split(",").filter(Boolean)), (i += 1);
    else if (flag === "--timeout-ms") (opts.timeoutMs = Number(value)), (i += 1);
    else if (flag === "--interval-ms") (opts.intervalMs = Number(value)), (i += 1);
    else throw new Error(`unknown flag ${flag}`);
  }
  if (!url || !/^(https?:\/\/|workers\.dev:[a-z0-9-]+$)/.test(url)) throw new Error("usage: wait-health.mjs <url> [--name LABEL] [--commit SHA] [--min-contract V] [--max-contract V] [--not-contract V,V] [--timeout-ms N] [--interval-ms N] [--soft]");
  return opts;
}

/** Polls until healthy; returns null when it is, or the last reason when time ran out. */
export async function waitHealthy(opts, { fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, log = console.log } = {}) {
  const until = now() + opts.timeoutMs;
  let reason = "never answered";
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetchImpl(opts.url, { headers: { accept: "application/json", "cache-control": "no-cache" }, signal: AbortSignal.timeout(20_000) });
      const body = await response.json().catch(() => null);
      reason = judge(response.status, body, opts);
    } catch (error) {
      reason = `did not answer (${error?.name ?? "error"})`;
    }
    if (reason === null) {
      log(`${opts.name} is healthy (attempt ${attempt}).`);
      return null;
    }
    if (now() + opts.intervalMs > until) return reason;
    log(`Attempt ${attempt}: ${opts.name} /health ${reason}; waiting.`);
    await sleep(opts.intervalMs);
  }
}

/** https://SCRIPT.<subdomain>.workers.dev/health, the subdomain read from Cloudflare's API. */
export async function workersDevUrl(script, { token, account, fetchImpl = fetch }) {
  if (!token || !account) throw new Error("workers.dev: needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.");
  const response = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/subdomain`, { headers: { authorization: `Bearer ${token}` } });
  const body = await response.json().catch(() => null);
  const subdomain = body?.result?.subdomain;
  if (!response.ok || typeof subdomain !== "string" || !/^[a-z0-9-]+$/.test(subdomain)) throw new Error(`the workers.dev subdomain lookup answered ${response.status}`);
  return `https://${script}.${subdomain}.workers.dev/health`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.url.startsWith("workers.dev:")) {
    opts.url = await workersDevUrl(opts.url.slice("workers.dev:".length), { token: process.env.CLOUDFLARE_API_TOKEN, account: process.env.CLOUDFLARE_ACCOUNT_ID });
  }
  const reason = await waitHealthy(opts);
  if (reason === null) return;
  // A Worker that answers and names a contract out of range is a real conflict, never softened.
  if (opts.soft && !/tex-contract \d/.test(reason)) {
    console.log(`::warning::${opts.name} /health ${reason}; going on, since that Worker is the other repository's.`);
    return;
  }
  console.error(`${opts.name} /health ${reason} after ${Math.round(opts.timeoutMs / 1000)}s.`);
  process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(String(error?.message ?? error));
    process.exit(2);
  });
}
