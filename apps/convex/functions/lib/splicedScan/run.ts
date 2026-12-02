/**
 * The splice scan's loop (`functions/splicedScan.ts` holds the Convex functions): for each workspace, hand its pages
 * to the gateway's scan door one ticket at a time, and add up what comes back.
 *
 * Only integers come back from the door (`apps/mcp/src/scan/door.js`), and only sums and a histogram leave this
 * file: a workspace's own result is folded into a bucket the moment it is finished, never kept or returned against
 * it (Reviewer, 2026-12-02: an ordinal or a per-workspace row re-identifies a small count).
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { GATEWAY_SECRET_ENV_VAR, randomOpaqueToken } from "../gatewayAuth";

export const SPLICED_SCAN_PATH = "/internal/scan/spliced";

/** The door's counts, in its order (`apps/mcp/src/scan/splicedCounts.js`). Any other key is refused. */
export const SCAN_COUNT_KEYS = [
  "notesRead",
  "sealedSkipped",
  "activityFiles",
  "activitySplicedLines",
  "formFiles",
  "formSplicedLines",
  "meetingNotes",
  "meetingBrokenFrontMatter",
  "captures",
  "captureBrokenFrontMatter",
] as const;

export type ScanCounts = Record<(typeof SCAN_COUNT_KEYS)[number], number>;

/** `activity` counts activity.md alone; `full` adds form responses, meeting notes and captures (the door's `SCAN_SCOPES`). */
export type ScanScope = "activity" | "full";

/** What makes a workspace "hit": every count that is a damaged line or note. */
const DAMAGE_KEYS = ["activitySplicedLines", "formSplicedLines", "meetingBrokenFrontMatter", "captureBrokenFrontMatter"] as const;

/**
 * Workspaces per bucket of damaged lines found in each: 0, 1, 2 to 5, 6 to 50, over 50. The names are identifiers
 * because Convex refuses any other key in an object validator, and refused the whole deploy for "0" (2026-12-02).
 */
export const HISTOGRAM_BUCKETS = ["none", "one", "twoToFive", "sixToFifty", "overFifty"] as const;

export function bucketOf(damaged: number): (typeof HISTOGRAM_BUCKETS)[number] {
  if (damaged <= 0) return "none";
  if (damaged === 1) return "one";
  if (damaged <= 5) return "twoToFive";
  if (damaged <= 50) return "sixToFifty";
  return "overFifty";
}

export function emptyScanCounts(): ScanCounts {
  return Object.fromEntries(SCAN_COUNT_KEYS.map((key) => [key, 0])) as ScanCounts;
}

export function damageOf(counts: ScanCounts): number {
  return DAMAGE_KEYS.reduce((sum, key) => sum + counts[key], 0);
}

/** A page's answer, read strictly: fixed keys of non-negative integers and a cursor string, or a failure code. */
export function readScanAnswer(body: unknown): { counts: ScanCounts; cursor: string | null } | "stale" | "failed" {
  if (!body || typeof body !== "object") return "failed";
  const answer = body as Record<string, unknown>;
  if (answer.ok !== true) return answer.error === "STALE" ? "stale" : "failed";
  const raw = answer.counts;
  if (!raw || typeof raw !== "object") return "failed";
  const counts = emptyScanCounts();
  const given = raw as Record<string, unknown>;
  if (Object.keys(given).length !== SCAN_COUNT_KEYS.length) return "failed";
  for (const key of SCAN_COUNT_KEYS) {
    const value = given[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return "failed";
    counts[key] = value;
  }
  const cursor = answer.cursor;
  if (cursor !== null && (typeof cursor !== "string" || cursor === "" || cursor.length > 4096)) return "failed";
  return { counts, cursor: cursor as string | null };
}

/** Pages one workspace may take before it is counted as failed: two hundred notes a page, so a hundred thousand. */
const MAX_PAGES = 500;
const PAGE_TIMEOUT_MS = 60_000;

/** One page, on its own single-use ticket; the ticket is dropped afterwards whatever happened. */
async function scanPage(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  bindingId: Id<"storageBindings">,
  scope: ScanScope,
  cursor: string | null,
  origin: string,
  options: { fetchImpl?: typeof fetch; env?: Record<string, string | undefined> },
): Promise<unknown> {
  const secret = (options.env ?? process.env)[GATEWAY_SECRET_ENV_VAR];
  if (!secret) return null;
  const ticket = randomOpaqueToken();
  const hashedTicket = await hashToken(ticket);
  await ctx.runMutation(internal.functions.splicedScan.mintScan, {
    hashedTicket,
    workspaceId,
    bindingId,
    scope,
    ...(cursor === null ? {} : { cursor }),
    now: Date.now(),
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
  try {
    const response = await (options.fetchImpl ?? fetch)(`${origin}${SPLICED_SCAN_PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ticket }),
      signal: controller.signal,
      redirect: "manual",
    });
    if (response.status !== 200) return null;
    return (await response.json().catch(() => null)) ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    await ctx.runMutation(internal.functions.splicedScan.dropScan, { hashedTicket }).catch(() => undefined);
  }
}

/** Every page of one workspace, summed; `null` when a page failed, so the workspace counts as failed, not as clean. */
export async function scanWorkspace(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  bindingId: Id<"storageBindings">,
  scope: ScanScope,
  origin: string,
  options: { fetchImpl?: typeof fetch; env?: Record<string, string | undefined> } = {},
): Promise<ScanCounts | null> {
  const sum = emptyScanCounts();
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer = readScanAnswer(await scanPage(ctx, workspaceId, bindingId, scope, cursor, origin, options));
    if (answer === "stale" || answer === "failed") return null;
    for (const key of SCAN_COUNT_KEYS) sum[key] += answer.counts[key];
    if (answer.cursor === null) return sum;
    cursor = answer.cursor;
  }
  return null;
}
