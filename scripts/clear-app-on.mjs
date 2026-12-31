#!/usr/bin/env node
/**
 * Clears the "on" that was recorded for an app by a job, everywhere but in one workspace, so every other one takes the
 * app's default (SUPA-542, `apps/mcp/src/apps/clearOn.js`), and counts how many really use the app. Counts only, unless
 * `--clear` is given. A choice somebody made is never changed, and running it again changes nothing.
 *
 * The run page of this public repository is read by anyone, so only totals are printed, beside the one workspace named on
 * the command line: no other workspace, no name and none of the CLI's own words.
 *
 *   cd apps/convex && CONVEX_DEPLOY_KEY=... node ../../scripts/clear-app-on.mjs projects --except=<handle> [--clear]
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const OUTCOMES = ["undecided", "recorded", "turnedOn", "turnedOff", "unreadable", "unanswered"];
const MAX_PAGES = 2_000;

/** Every workspace with storage. Refuses a list that is cut short, because a workspace left out would keep the app. */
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

/** The one workspace left as it is. Refuses a handle that names none here, or everybody would be cleared. */
export function excepted(call, slug, ids) {
  let id = null;
  try {
    id = call("functions/workspaceObjectsRows:workspaceBySlug", { slug });
  } catch {
    // The CLI's own words are not repeated.
  }
  if (typeof id !== "string" || !ids.includes(id)) throw new Error("the workspace to leave alone was not found");
  return id;
}

/**
 * The totals, one workspace at a time, the excepted one apart and never written. `using` counts each workspace with any use
 * once, and `uses` each kind of use. `failed` is one nothing is known about; run it again.
 */
export function clearOn(call, app, { except, clear = false }) {
  const ids = workspaces(call);
  const left = excepted(call, except, ids);
  const ask = (workspaceId, dryRun) => {
    const answer = call("functions/files:runFileOperation", { workspaceId, scope: "private", operation: { kind: "contextAppClear", appId: app, dryRun } });
    if (answer?.kind !== "contextAppCleared" || !OUTCOMES.includes(answer.outcome)) throw new Error("no answer");
    return answer;
  };
  const totals = { cleared: clear, except: null, workspaces: 0, ...Object.fromEntries(OUTCOMES.map((outcome) => [outcome, 0])), told: 0, failed: 0, using: 0, useUnknown: 0, uses: {} };
  try {
    const { outcome, uses } = ask(left, true);
    totals.except = { outcome, uses };
  } catch {
    totals.failed += 1;
  }
  for (const workspaceId of ids) {
    if (workspaceId === left) continue;
    totals.workspaces += 1;
    try {
      const { outcome, uses, told } = ask(workspaceId, !clear);
      totals[outcome] += 1;
      if (told === true) totals.told += 1;
      if (uses === null) totals.useUnknown += 1;
      else if (uses.length > 0) totals.using += 1;
      for (const use of uses ?? []) totals.uses[use] = (totals.uses[use] ?? 0) + 1;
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
  const [app, named, ...flags] = process.argv.slice(2);
  try {
    const except = /^--except=([a-z0-9][a-z0-9-]{0,63})$/.exec(named ?? "")?.[1];
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(app ?? "") || except === undefined || flags.some((flag) => flag !== "--clear")) throw new Error("usage: clear-app-on.mjs <app> --except=<handle> [--clear]");
    const totals = clearOn(convex, app, { except, clear: flags.includes("--clear") });
    console.log(`clear-app-on: ${JSON.stringify(totals)}`);
    // None of these was settled. Run it again, or look at why.
    if (totals.failed + totals.unreadable + totals.unanswered > 0) process.exitCode = 1;
  } catch (error) {
    console.error(`clear-app-on: ${error.message}`);
    process.exitCode = 1;
  }
}
