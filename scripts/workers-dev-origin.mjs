#!/usr/bin/env node
/**
 * Prints https://SCRIPT.<subdomain>.workers.dev for a Worker with no hostname of its own, the subdomain read from
 * Cloudflare (CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID), as `wait-health.mjs` reads it. For a build that has to
 * name such a Worker (the web app framing the live-mock sandbox, `context-embed`), so the account's subdomain is
 * looked up at build time and never written into this public repository.
 *
 *   node scripts/workers-dev-origin.mjs context-embed-staging
 */

import { pathToFileURL } from "node:url";
import { workersDevUrl } from "./wait-health.mjs";

/** The origin (no path) of `script` on the account's workers.dev subdomain. */
export async function workersDevOrigin(script, options) {
  if (!/^[a-z0-9-]+$/.test(script ?? "")) throw new Error("usage: workers-dev-origin.mjs <script-name>");
  return new URL(await workersDevUrl(script, options)).origin;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const origin = await workersDevOrigin(process.argv[2], { token: process.env.CLOUDFLARE_API_TOKEN, account: process.env.CLOUDFLARE_ACCOUNT_ID });
  process.stdout.write(`${origin}\n`);
}
