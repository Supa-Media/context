/**
 * The splice scan's loop (`functions/splicedScan.ts` holds the Convex functions): for each workspace, hand its pages
 * to the gateway's scan door one ticket at a time, and add up what comes back.
 *
 * Only integers come back from the door, and only sums and a histogram leave this file: a workspace's own result is
 * folded into a bucket the moment it is finished, never kept or returned against it (Reviewer, 2026-12-02: an ordinal
 * or a per-workspace row re-identifies a small count). A workspace that fails is the one exception: its id and a reason
 * code are kept, so a later run could retry only those (Grok Bot, 2026-12-02); the ids leave only sealed.
 *
 * The gateway's door (`/internal/scan/spliced`) and the control plane's `/gateway/scan/open` were removed once the one
 * run was done (Architect, 2026-12-02). A later run needs both back, by reverting that pull request, and Billy's and
 * Architect's written yes first.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { GATEWAY_SECRET_ENV_VAR, randomOpaqueToken } from "../gatewayAuth";

export const SPLICED_SCAN_PATH = "/internal/scan/spliced";

/** The door's counts, in its order (the door's own list, removed with it). Any other key is refused. */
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

/**
 * Why a workspace counted as failed, one code each (Architect, 2026-12-02: the cause of failures as counts by reason,
 * never names). The door's own codes come through as they are; the rest say where the page went wrong on this side.
 */
export const FAILURE_REASONS = [
  "STALE",
  "UNAVAILABLE",
  "MISMATCH",
  "BAD_CURSOR",
  "SCAN_FAILED",
  "NO_SECRET",
  "HTTP_STATUS",
  "NO_RESPONSE",
  "BAD_ANSWER",
  "TOO_MANY_PAGES",
] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];
const DOOR_FAILURES: ReadonlySet<string> = new Set(["STALE", "UNAVAILABLE", "MISMATCH", "BAD_CURSOR", "SCAN_FAILED"]);

/** A page that did not come back as counts: why, as one code. */
export type PageFailure = { failure: FailureReason };

/** A page's answer, read strictly: fixed keys of non-negative integers and a cursor string, or why it failed. */
export function readScanAnswer(body: unknown): { counts: ScanCounts; cursor: string | null } | PageFailure {
  if (!body || typeof body !== "object") return { failure: "BAD_ANSWER" };
  const answer = body as Record<string, unknown>;
  if (answer.ok !== true) {
    return { failure: typeof answer.error === "string" && DOOR_FAILURES.has(answer.error) ? (answer.error as FailureReason) : "BAD_ANSWER" };
  }
  const raw = answer.counts;
  if (!raw || typeof raw !== "object") return { failure: "BAD_ANSWER" };
  const counts = emptyScanCounts();
  const given = raw as Record<string, unknown>;
  if (Object.keys(given).length !== SCAN_COUNT_KEYS.length) return { failure: "BAD_ANSWER" };
  for (const key of SCAN_COUNT_KEYS) {
    const value = given[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return { failure: "BAD_ANSWER" };
    counts[key] = value;
  }
  const cursor = answer.cursor;
  if (cursor !== null && (typeof cursor !== "string" || cursor === "" || cursor.length > 4096)) return { failure: "BAD_ANSWER" };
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
): Promise<PageFailure | { body: unknown }> {
  const secret = (options.env ?? process.env)[GATEWAY_SECRET_ENV_VAR];
  if (!secret) return { failure: "NO_SECRET" };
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
    if (response.status !== 200) return { failure: "HTTP_STATUS" };
    return { body: await response.json().catch(() => null) };
  } catch {
    // Refused, unreachable, or past the page's minute.
    return { failure: "NO_RESPONSE" };
  } finally {
    clearTimeout(timer);
    await ctx.runMutation(internal.functions.splicedScan.dropScan, { hashedTicket }).catch(() => undefined);
  }
}

/**
 * Every page of one workspace, summed; or, when a page failed, why, so the workspace counts as failed (never as clean)
 * and the run can say how many failed for each reason.
 */
export async function scanWorkspace(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  bindingId: Id<"storageBindings">,
  scope: ScanScope,
  origin: string,
  options: { fetchImpl?: typeof fetch; env?: Record<string, string | undefined> } = {},
): Promise<ScanCounts | PageFailure> {
  const sum = emptyScanCounts();
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const page = await scanPage(ctx, workspaceId, bindingId, scope, cursor, origin, options);
    const answer = "failure" in page ? page : readScanAnswer(page.body);
    if ("failure" in answer) return answer;
    for (const key of SCAN_COUNT_KEYS) sum[key] += answer.counts[key];
    if (answer.cursor === null) return sum;
    cursor = answer.cursor;
  }
  return { failure: "TOO_MANY_PAGES" };
}
