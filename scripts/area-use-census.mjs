#!/usr/bin/env node
/**
 * How many workspaces use the Areas app, and how (SUPA-553): having an Areas folder is not using it, so an owner, a goal
 * and a routine that came due for a bot are counted apart. Each workspace's object answers in numbers
 * (`apps/mcp/src/workspaceStore/areaUse.js`), so no note, name or path reaches this process.
 *
 * The run page of this public repository is read by anyone: only totals are printed, and the CLI's own words never are.
 * Read-only, and safe to run again.
 *
 *   cd apps/convex && CONVEX_DEPLOY_KEY=... node ../../scripts/area-use-census.mjs
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { tableRows } from "./routine-writer-census.mjs";

/** Every id once, or a refusal: a list with a hole in it would undercount without saying so. */
export function idsOf(rows) {
  const ids = rows.map((row) => row?._id);
  if (ids.length === 0 || ids.some((id) => typeof id !== "string" || id === "")) throw new Error("listing the workspaces failed");
  return [...new Set(ids)];
}

/** Workspaces with at least one of each. `unanswered` is one nothing is known about, `partly` one with an `about.md` that couldn't be read. */
export function census(ids, call) {
  const totals = { workspaces: ids.length, unanswered: 0, partly: 0, folder: 0, areas: 0, owner: 0, goalOrMetric: 0, routine: 0, routineDue30Days: 0, ownerGoalOrDue: 0 };
  for (const workspaceId of ids) {
    let use = null;
    try {
      const answer = call("functions/files:runFileOperation", { workspaceId, scope: "private", operation: { kind: "areaUse" } });
      if (answer?.kind === "areaUse") use = answer.use;
    } catch {
      // Counted below. The CLI's own words are not repeated.
    }
    if (!use) {
      totals.unanswered += 1;
      continue;
    }
    if (use.unread > 0) totals.partly += 1;
    if (use.folder) totals.folder += 1;
    if (use.areas > 0) totals.areas += 1;
    if (use.owned > 0) totals.owner += 1;
    if (use.measured > 0) totals.goalOrMetric += 1;
    if (use.routines > 0) totals.routine += 1;
    if (use.due > 0) totals.routineDue30Days += 1;
    if (use.owned > 0 || use.measured > 0 || use.due > 0) totals.ownerGoalOrDue += 1;
  }
  return totals;
}

const npx = (args) => execFileSync("npx", args, { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 512 * 1024 * 1024 }).toString();
const convex = (name, args) => JSON.parse(npx(["convex", "run", name, JSON.stringify(args)]));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const totals = census(idsOf(tableRows("workspaces", npx)), convex);
    console.log(`area-use-census: ${JSON.stringify(totals)}`);
    // The totals are short by these. Run it again, or look at why.
    if (totals.unanswered > 0) process.exitCode = 1;
  } catch (error) {
    console.error(`area-use-census: ${error.message}`);
    process.exitCode = 1;
  }
}
