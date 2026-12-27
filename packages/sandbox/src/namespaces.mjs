#!/usr/bin/env node
/**
 * Durable Object namespace headroom for previews.
 *
 *   node packages/sandbox/src/namespaces.mjs check <N> [--recreate]   fail before a preview would hit the cap
 *   node packages/sandbox/src/namespaces.mjs count       print the account's count and headroom
 *
 * Cloudflare allows 500 Durable Object classes (namespaces) per account on Workers Paid, and every
 * class on every Worker is one. A preview with Tex (gateway, texting assistant, emulators) made about
 * 20 and one without it about 12, each class in a namespace of its own. A new preview keeps the gateway's eleven
 * in one (`pool/objects.mjs`), so it makes 2 without Tex, and Tex's own beside them. Reaching the cap mid-deploy
 * left a half-deployed preview that failed with code 10067. `check` runs before any Worker deploys:
 * a preview passes when its remaining namespace budget fits above the reserve. A count holds nothing by
 * itself, so a run that will add namespaces first takes the one place (scripts/preview-room.mjs), and `check`
 * refuses one that does not hold it (PREVIEW_HOLDS_PLACE).
 *
 * Environment: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID.
 * Tests: `node --test packages/sandbox/src/namespaces.test.mjs`.
 */
import { pathToFileURL } from "node:url";
import { POOL_BINDINGS } from "./pool/registry.mjs";
import { cloudflareApi, workerPullRequest } from "./cleanup.mjs";

/** Cloudflare's per-account limit on Durable Object classes (Workers Paid). */
export const NAMESPACE_LIMIT = 500;
/** What one full preview makes: the gateway's classes, the texting assistant's, the emulators'. */
export const PREVIEW_NAMESPACES = 22;
/** The texting assistant's share of those (Supa-Media/tex's preview migrations), made only when the preview has Tex. */
export const TEX_NAMESPACES = 8;
/** How far the budget sits above what a finished preview really makes (12 without Tex, about 20 with). */
export const BUDGET_SLACK = 1;
/** One more for a preview made before BotStore (#1780) with a namespace per class or `v1`: it is finished without that class. */
export const OLDER_LAYOUT_SLACK = BUDGET_SLACK + 2;
/** What a preview saves by its objects' layout (`pool/objects.mjs`): `v1` makes four classes one, `v2` all eleven. */
export const SHARED_OBJECT_SAVINGS = Object.freeze({ v1: 3, v2: 11 });
/** Kept free for production and staging, which add a class with a migration and must never be the one refused. */
export const RESERVED_NAMESPACES = 20;
/** The sweep warns when fewer than this many are free. */
export const LOW_HEADROOM = 100;

/** Every Durable Object namespace in the account, as `{ script, class }`. */
export async function listNamespaces(api, account) {
  const result = await api.request("GET", `/accounts/${account}/workers/durable_objects/namespaces?per_page=1000`);
  if (!Array.isArray(result)) throw new Error("Could not list Durable Object namespaces (not a list).");
  if (result.length >= 1000) throw new Error("More than 1,000 Durable Object namespaces were listed; the count cannot be trusted.");
  return result.map((ns) => ({ script: ns.script ?? "", class: ns.class ?? "" }));
}

/** The account's count: in use, free, and how many belong to each pull request's preview. */
export function summarize(namespaces) {
  const byPullRequest = new Map();
  for (const ns of namespaces) {
    const n = workerPullRequest(ns.script);
    if (n) byPullRequest.set(n, (byPullRequest.get(n) ?? 0) + 1);
  }
  const previews = [...byPullRequest.values()].reduce((a, b) => a + b, 0);
  return { used: namespaces.length, free: NAMESPACE_LIMIT - namespaces.length, previews, byPullRequest };
}

/**
 * Whether pull request `n`'s remaining preview budget fits above the reserve, and whether this deploy adds
 * namespaces, so it needs the place. A finished preview is only the budget's slack short and adds none, or, in an
 * older layout, at most the one class added since. In `v2` two short is half made, so it keeps the smaller slack.
 */
export function headroomFor(summary, n, { recreate = false, shared = false, tex = true, objects = null } = {}) {
  const existing = recreate ? 0 : (summary.byPullRequest.get(String(n)) ?? 0);
  const needed = Math.max(0, PREVIEW_NAMESPACES - (shared ? POOL_BINDINGS.length : 0) - (tex ? 0 : TEX_NAMESPACES) - (SHARED_OBJECT_SAVINGS[objects] ?? 0) - existing);
  const slack = existing > 0 && objects !== "v2" ? OLDER_LAYOUT_SLACK : BUDGET_SLACK;
  return { ok: needed === 0 || summary.free - needed >= RESERVED_NAMESPACES, needed, existing, adds: needed > slack };
}

/** The line the sweep logs, and its warning when headroom is low. */
export function headroomLines(summary) {
  const lines = [`Durable Object namespaces: ${summary.used} of ${NAMESPACE_LIMIT} in use, ${summary.previews} by ${summary.byPullRequest.size} preview(s), ${summary.free} free.`];
  if (summary.free < LOW_HEADROOM) {
    lines.push(`::warning::Only ${summary.free} Durable Object namespaces are free, room for about ${Math.max(0, Math.floor((summary.free - RESERVED_NAMESPACES) / PREVIEW_NAMESPACES))} more preview(s).`);
  }
  return lines;
}

async function main(argv) {
  const env = process.env;
  const [command, value, flag] = argv;
  if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) throw new Error("needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID");
  const summary = summarize(await listNamespaces(cloudflareApi(env.CLOUDFLARE_API_TOKEN), env.CLOUDFLARE_ACCOUNT_ID));
  for (const line of headroomLines(summary)) console.log(line);
  if (command === "count") return;
  if (command === "check") {
    if (!/^[1-9][0-9]{0,6}$/.test(value ?? "") || argv.length > 3 || (flag && flag !== "--recreate")) {
      throw new Error("usage: namespaces.mjs check <pull request number> [--recreate]");
    }
    const { ok, needed, adds } = headroomFor(summary, value, { recreate: flag === "--recreate", shared: env.PREVIEW_GATEWAY_POOL === "yes", tex: env.PREVIEW_TEX !== "no", objects: env.PREVIEW_SHARED_OBJECTS });
    if (adds && env.PREVIEW_HOLDS_PLACE !== "true") {
      console.error(
        `::error::This preview needs ${needed} more Durable Object namespaces, but this run did not wait for its turn to add them. ` +
          "Nothing was deployed to Cloudflare. Re-run all jobs, not only the failed one, and it takes its turn.",
      );
      process.exitCode = 1;
      return;
    }
    if (ok) return;
    console.error(
      `::error::No room for this preview: it needs ${needed} Durable Object namespaces and only ${summary.free} of ${NAMESPACE_LIMIT} are free ` +
        `(${RESERVED_NAMESPACES} are kept for production and staging). Close a pull request you are not testing, ` +
        "then run Preview cleanup (it deletes closed pull requests' previews) and push again.",
    );
    process.exitCode = 1;
    return;
  }
  throw new Error(`unknown command "${command}" (check <N> | count)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
