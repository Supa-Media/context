#!/usr/bin/env node
/**
 * Records "on" for an app in every workspace that already uses it, before the app starts off for everyone nobody has
 * chosen for (SUPA-542, `apps/mcp/src/apps/keepOn.js`). Counts only, unless `--record` is given. A choice somebody made
 * is never changed, and running it again changes nothing.
 *
 * The run page of this public repository is read by anyone, so only totals are printed: no workspace, no name and none
 * of the CLI's own words.
 *
 *   cd apps/convex && CONVEX_DEPLOY_KEY=... node ../../scripts/keep-app-on.mjs projects [--record]
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const OUTCOMES = ["chosen", "unreadable", "unused", "used", "unanswered"];
const MAX_PAGES = 2_000;

/** Every workspace with storage. Refuses a list that is cut short, because a workspace left out would lose the app. */
export function workspaces(call) {
  const ids = [];
  const seen = new Set();
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    let answer;
    try {
      answer = call("functions/workspaceObjectsRows:workspacesPage", { cursor });
    } catch {
      throw new Error("listing the workspaces failed");
    }
    if (!Array.isArray(answer?.ids) || typeof answer.done !== "boolean") throw new Error("listing the workspaces failed");
    ids.push(...answer.ids);
    if (answer.done) return [...new Set(ids)];
    if (typeof answer.cursor !== "string" || seen.has(answer.cursor)) throw new Error("listing the workspaces failed");
    seen.add(answer.cursor);
    cursor = answer.cursor;
  }
  throw new Error("listing the workspaces failed");
}

/** The totals, one workspace at a time. `failed` is one nothing is known about; run it again. */
export function keepOn(call, app, { record = false } = {}) {
  const totals = { recorded: record, workspaces: 0, ...Object.fromEntries(OUTCOMES.map((outcome) => [outcome, 0])), told: 0, failed: 0 };
  for (const workspaceId of workspaces(call)) {
    totals.workspaces += 1;
    try {
      const answer = call("functions/files:runFileOperation", { workspaceId, scope: "private", operation: { kind: "contextAppKeep", appId: app, dryRun: !record } });
      if (answer?.kind !== "contextAppKept" || !OUTCOMES.includes(answer.outcome)) throw new Error("no answer");
      totals[answer.outcome] += 1;
      if (answer.told === true) totals.told += 1;
    } catch {
      totals.failed += 1;
    }
  }
  return totals;
}

function convex(name, args) {
  return JSON.parse(execFileSync("npx", ["convex", "run", name, JSON.stringify(args)], { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 }).toString());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [app, ...flags] = process.argv.slice(2);
  try {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(app ?? "") || flags.some((flag) => flag !== "--record")) throw new Error("usage: keep-app-on.mjs <app> [--record]");
    const totals = keepOn(convex, app, { record: flags.includes("--record") });
    console.log(`keep-app-on: ${JSON.stringify(totals)}`);
    // Neither kind was recorded, and each would lose the app. Run it again, or look at why.
    if (totals.failed + totals.unreadable > 0) process.exitCode = 1;
  } catch (error) {
    console.error(`keep-app-on: ${error.message}`);
    process.exitCode = 1;
  }
}
