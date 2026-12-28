#!/usr/bin/env node
/**
 * How many group chat routines have nobody to run as (`writer_unknown`; SUPA-464, `projects/tex-group-reminders-lost`).
 *
 * The scheduler used to forget who saved a group's reminder, and such a row never runs. The fix went live at
 * 2026-12-25T21:07:59Z (context#2104), and the brief's measure is that no group reminder saved in the 24 hours after
 * it is left like that. A group routine is a row in a workspace that is not personal: a shared workspace's `chat:`
 * routine, or a chat's home routine in the pin. Read with `convex data` from the existing tables: no Convex function
 * is added for it (scripts/check-convex-scope.mjs).
 *
 * It reads rows as they are now: one deleted since, or saved again by somebody who can write (which clears the code),
 * is not counted.
 *
 * The rows stay in this process. The run page of this public repository is read by anyone, so only counts are
 * printed, and the CLI's stderr is never passed through. Read-only.
 *
 *   cd apps/convex && CONVEX_DEPLOY_KEY=... node ../../scripts/routine-writer-census.mjs
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** When context#2104 reached production. */
export const FIX_LIVE_AT = Date.parse("2026-12-25T21:07:59Z");
const WINDOW_MS = 24 * 60 * 60 * 1000;
// Convex refuses a page over 32,000 items and the CLI asks for --limit + 1, so a read that returns LIMIT rows may be
// cut short, and the run refuses rather than count from part of a table.
export const LIMIT = 31999;

/** The counts, from the two tables' rows. `now` says whether the window has closed. */
export function count(routines, workspaces, now = Date.now()) {
  const kinds = new Map(workspaces.map((row) => [row._id, row.kind]));
  const out = { windowOver: now >= FIX_LIVE_AT + WINDOW_MS, groupRoutines: 0, unknown: 0, createdInWindow: 0, unknownCreatedInWindow: 0 };
  for (const row of routines) {
    const kind = kinds.get(row.workspaceId);
    if (kind === undefined || kind === "personal") continue;
    const unknown = row.lastOutcome === "writer_unknown";
    const inWindow = row._creationTime >= FIX_LIVE_AT && row._creationTime < FIX_LIVE_AT + WINDOW_MS;
    out.groupRoutines += 1;
    if (unknown) out.unknown += 1;
    if (inWindow) out.createdInWindow += 1;
    if (unknown && inWindow) out.unknownCreatedInWindow += 1;
  }
  return out;
}

/** One table's rows. Its errors name the table only: the CLI's own words can hold row values. */
export function tableRows(name, run) {
  let rows;
  try {
    const out = run(["convex", "data", name, "--limit", String(LIMIT), "--format", "jsonLines"]);
    rows = out.split("\n").filter((text) => text.startsWith("{")).map((text) => JSON.parse(text));
  } catch {
    throw new Error(`reading ${name} failed`);
  }
  if (rows.length >= LIMIT) throw new Error(`${name} holds more rows than one read returns`);
  return rows;
}

function npx(args) {
  return execFileSync("npx", args, { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 512 * 1024 * 1024 }).toString();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(`census: ${JSON.stringify(count(tableRows("routines", npx), tableRows("workspaces", npx)))}`);
  } catch (error) {
    console.error(`routine-writer-census: ${error.message}`);
    process.exitCode = 1;
  }
}
