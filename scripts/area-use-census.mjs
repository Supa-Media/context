#!/usr/bin/env node
/**
 * How many workspaces use the Areas app, and how, and "on" recorded for those that do (SUPA-553): having an Areas folder is not using it, so an owner, a goal
 * and a routine that came due for a bot are counted apart. Each workspace's object answers in numbers
 * (`apps/mcp/src/workspaceStore/areaUse.js`), so no note, name or path reaches this process.
 *
 * The run page of this public repository is read by anyone: only totals are printed, and the CLI's own words never are.
 * Nothing is written without `--record=N`, which counts first and refuses where the count is far from the N workspaces
 * expected, or a workspace that isn't one of them has a routine, which would stop once Areas starts off. Then it records
 * "on" where Areas is used or nothing is known, never over a choice a person made. Safe to run again.
 *
 *   cd apps/convex && CONVEX_DEPLOY_KEY=... node ../../scripts/area-use-census.mjs [--record=5]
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

/** The refusals a call can end in that say why, and nothing of a workspace. */
const CODES = ["STORAGE_NOT_CONNECTED", "STORAGE_UNUSABLE", "STORAGE_FAILED", "STORAGE_UNSAFE", "CONFLICT", "WORKSPACE_NOT_FOUND"];

/**
 * Why a workspace gave neither a count nor its switch, so that none is taken to be empty: `onAComputer` keeps its notes
 * on somebody's own computer, `STORAGE_NOT_CONNECTED` has no storage Context can reach (never connected, or since
 * disconnected), so nothing of it runs or can be recorded.
 */
function unreachedWhy(workspaceId, call, onComputers) {
  if (onComputers.has(workspaceId)) return "onAComputer";
  try {
    call("functions/files:runFileOperation", { workspaceId, scope: "private", operation: { kind: "contextAppKeep", appId: "areas", dryRun: true } });
    return "answered";
  } catch (error) {
    return CODES.find((code) => String(error?.stderr ?? "").includes(code)) ?? "other";
  }
}

/**
 * Workspaces with at least one of each. `unanswered` is one nothing is known about, by its reason in `why`, `partly` one
 * with an `about.md` that couldn't be read. `quietRoutine` has routines, no other use and no choice
 * made, so they would stop. `toKeep` is used or not known, and `missed` those of them whose switch couldn't be reached or,
 * once recorded, whose object wasn't told. `unreached` gave neither a count nor a switch, by its reason.
 */
export function census(ids, call, keep = "look", onComputers = new Set()) {
  const totals = { workspaces: ids.length, unanswered: 0, partly: 0, folder: 0, areas: 0, owner: 0, goalOrMetric: 0, routine: 0, routineDue30Days: 0, ownerGoalOrDue: 0, quietRoutine: 0, missed: 0, why: {}, switch: {}, unreached: {}, toKeep: 0, recorded: 0, told: 0 };
  const tally = (of, key) => { of[key] = (of[key] ?? 0) + 1; };
  for (const workspaceId of ids) {
    let use = null;
    let found = null;
    try {
      const answer = call("functions/files:runFileOperation", { workspaceId, scope: "private", operation: { kind: "areaUse", keep } });
      if (answer?.kind !== "areaUse" || !answer.keep) throw new Error("no answer");
      use = answer.use;
      found = answer.keep;
      if (!use) tally(totals.why, answer.why);
      tally(totals.switch, answer.keep.was);
      if (!use && found.was === "failed") tally(totals.unreached, unreachedWhy(workspaceId, call, onComputers));
      if (answer.keep.used !== "no") {
        totals.toKeep += 1;
        if (answer.keep.was === "failed" || (keep === "record" && !answer.keep.told)) totals.missed += 1;
      }
      if (answer.keep.recorded) totals.recorded += 1;
      if (answer.keep.told) totals.told += 1;
    } catch (error) {
      // The CLI's own words are not repeated, only which of these they held.
      tally(totals.why, CODES.find((code) => String(error?.stderr ?? "").includes(code)) ?? "other");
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
    if (use.routines > 0 && found.used === "no" && ["undecided", "failed"].includes(found.was)) totals.quietRoutine += 1;
  }
  return totals;
}

/** Why recording "on" must not go ahead after this count, or null. */
export function refusal(totals, expected) {
  if (totals.quietRoutine > 0) return "a workspace that would go off has a routine";
  return Math.abs(totals.ownerGoalOrDue - expected) > 2 ? "the count is far from the one expected" : null;
}

const npx = (args) => execFileSync("npx", args, { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 512 * 1024 * 1024 }).toString();
const convex = (name, args) => JSON.parse(npx(["convex", "run", name, JSON.stringify(args)]));

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const flags = process.argv.slice(2);
    const expected = /^--record=(\d{1,4})$/.exec(flags[0] ?? "")?.[1];
    if (flags.length > (expected === undefined ? 0 : 1)) throw new Error("usage: area-use-census.mjs [--record=<workspaces expected>]");
    const rows = tableRows("workspaces", npx);
    const ids = idsOf(rows);
    const onComputers = new Set(rows.filter((row) => row.localServerHash !== undefined).map((row) => row._id));
    const totals = census(ids, convex, "look", onComputers);
    console.log(`area-use-census: ${JSON.stringify(totals)}`);
    if (expected !== undefined) {
      const why = refusal(totals, Number(expected));
      if (why !== null) throw new Error(`nothing recorded: ${why}`);
      const after = census(ids, convex, "record", onComputers);
      console.log(`area-use-census, recorded: ${JSON.stringify(after)}`);
      // Each of these would lose Areas once it starts off. Run it again, or look at why.
      if (after.missed + after.unanswered > 0) process.exitCode = 1;
    }
  } catch (error) {
    console.error(`area-use-census: ${error.message}`);
    process.exitCode = 1;
  }
}
