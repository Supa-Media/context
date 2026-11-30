#!/usr/bin/env node

/**
 * Whether a pull request's preview gateway still holds Tex's live objects.
 *
 * Tex's chat, job and Lab job objects are the preview's Tex Worker's (Supa-Media/tex's wrangler.jsonc), as they are
 * staging's and production's. A preview made before that holds them in its gateway, which no longer exports the
 * classes, and Cloudflare refuses a gateway version that drops a class its existing objects depend on. Its objects are
 * throwaway test data, so the deploy deletes such a preview whole and makes it again from scratch
 * (`cleanup.mjs delete`, .github/workflows/deploy-preview.yml). This script only answers the question; it deletes
 * nothing.
 *
 *   node packages/sandbox/src/tex-home.mjs <N>
 *
 * Prints `gateway` (the gateway holds one of the classes) or `agent` (it holds none), and the classes found. Reads
 * CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID. Exits 1 when the list cannot be read, so an unanswered question
 * never deletes anything.
 */
import { pathToFileURL } from "node:url";
import { PR_PATTERN } from "./config.mjs";
import { listNamespaces } from "../../../scripts/wait-durable-object-home.mjs";

/** The classes a preview gateway made before the move holds and the gateway no longer exports. */
export const MOVED_CLASSES = Object.freeze(["TexChat", "TexJob", "LabJob"]);

/** Which of the moved classes pull request `pr`'s gateway holds, given the account's namespaces (`[{ script, class }]`). */
export function heldByGateway(namespaces, pr) {
  if (!PR_PATTERN.test(String(pr))) throw new Error("the pull request must be a positive whole number");
  const gateway = `context-mcp-pr${pr}`;
  const held = new Set();
  for (const namespace of namespaces ?? []) {
    if (namespace?.script === gateway && MOVED_CLASSES.includes(namespace.class)) held.add(namespace.class);
  }
  return MOVED_CLASSES.filter((name) => held.has(name));
}

async function main(argv) {
  const [pr] = argv;
  if (!PR_PATTERN.test(String(pr ?? ""))) {
    process.stderr.write("usage: tex-home.mjs <N>\n");
    return 2;
  }
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !account) {
    process.stderr.write("CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are required.\n");
    return 2;
  }
  try {
    const held = heldByGateway(await listNamespaces({ token, account }), pr);
    process.stdout.write(held.length > 0 ? `gateway ${held.join(" ")}\n` : "agent\n");
    return 0;
  } catch (error) {
    process.stderr.write(`${String(error?.message ?? error)}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
