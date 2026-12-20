#!/usr/bin/env node

/**
 * Whether a pull request's preview gateway is a legacy one: it has no POOL_AUTH marker, so
 * scripts/preview-do-route.mjs refuses to deploy over it ("Legacy preview requires migration").
 * Its data is throwaway test data, so the deploy deletes it whole and makes it again
 * (`cleanup.mjs delete`, .github/workflows/deploy-preview.yml), as it does for a gateway that
 * still holds Tex's objects. This script only answers the question; it deletes nothing.
 *
 *   node packages/sandbox/src/legacy-auth.mjs <N>
 *
 * Prints `legacy` or `current`. A gateway that does not exist prints `current` (nothing to
 * delete). Any answer other than 200 or 404 exits 1, so an unanswered question deletes nothing.
 */
import { pathToFileURL } from "node:url";
import { PR_PATTERN } from "./config.mjs";

/** True when the gateway's bindings carry no POOL_AUTH marker at all. */
export function isLegacyGateway(bindings) {
  if (!Array.isArray(bindings)) throw new Error("Incomplete preview binding state");
  return !bindings.some((b) => b?.name === "POOL_AUTH");
}

async function main(argv) {
  const [pr] = argv;
  if (!PR_PATTERN.test(String(pr ?? ""))) {
    process.stderr.write("usage: legacy-auth.mjs <N>\n");
    return 2;
  }
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !account) {
    process.stderr.write("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required.\n");
    return 2;
  }
  try {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/context-mcp-pr${pr}/settings`, {
      headers: { Authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(20000),
    });
    if (response.status === 404) { process.stdout.write("current\n"); return 0; }
    if (!response.ok) throw new Error(`Cannot read preview bindings, HTTP ${response.status}`);
    const body = await response.json();
    if (!body.success) throw new Error("Incomplete preview binding state");
    process.stdout.write(isLegacyGateway(body.result?.bindings) ? "legacy\n" : "current\n");
    return 0;
  } catch (error) {
    process.stderr.write(`${String(error?.message ?? error)}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
