/**
 * Handing one page of a whole-bucket move, or of the managed-storage
 * encryption walk, to the gateway's mover, so the files go bucket to bucket
 * (or are sealed in place) inside Cloudflare and never through this
 * deployment (owner, 2026-10-14: "we should not be downloading items into
 * Convex and back").
 *
 * `STORAGE_MOVER_ORIGIN` is the gateway's origin. Unset, a page runs in the
 * action (`migrationRun.ts`). Every real deployment sets it, a self-hosted one
 * too (`apps/mcp/SETUP.md`): without it nobody can be put on their object, and
 * only an object answers a sign-in (`accessHandOff/objectMint.ts`).
 *
 * The request carries the gateway secret and a ticket, and nothing else: the
 * mover spends the ticket at `/gateway/mover/open` and gets the buckets back
 * from `managedProvisioning.openMoverPage`. The answer is counts, a cursor and
 * the names of files left behind; a failure is one of the codes the action
 * already retries or ends on.
 */

import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import { hashToken } from "./crypto";
import { GATEWAY_SECRET_ENV_VAR, randomOpaqueToken } from "./gatewayAuth";
import { MOVER_PAGE_TIMEOUT_MS } from "./managedProvisioningFns/constants";
import type { MigrationPageResult } from "./managedProvisioningFns/migrationRun";

/** The phases of retired jobs, kept in the schema only for leftover rows. */
export type RetiredPhase = "carry" | "id_copy" | "id_check" | "cleanup_list" | "cleanup_delete";
export type TicketPhase = Exclude<Doc<"moverTickets">["phase"], RetiredPhase>;
/**
 * The job a ticket names. `mintPage` checks that exactly one is set, and that
 * a job's own phases carry its own fields, so a loose type here is safe.
 */
type TicketFor = {
  migrationId?: Id<"managedStorageMigrations">;
  walkRunId?: number;
};

export const STORAGE_MOVER_ORIGIN_ENV_VAR = "STORAGE_MOVER_ORIGIN";
const MOVER_PAGE_PATH = "/internal/mover/page";
const FAILURE_CODES = new Set(["OBJECT_TOO_LARGE", "VERIFY_FAILED", "SOURCE_UNAVAILABLE", "COPY_FAILED"]);

/** The mover's origin, or `null` to run pages here. Only https, or loopback for development. */
export function storageMoverOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env[STORAGE_MOVER_ORIGIN_ENV_VAR]?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) return null;
  return url.origin;
}

/** A walk failure's own code, as the gateway's walk names it; never text. */
const WALK_CODE = /^[A-Z_]{3,40}$/;

function readResult(body: unknown): MigrationPageResult | "stale" {
  if (!body || typeof body !== "object") throw new Error("COPY_FAILED");
  const answer = body as Record<string, unknown>;
  if (answer.ok !== true) {
    if (answer.error === "STALE") return "stale";
    throw new Error(typeof answer.error === "string" && FAILURE_CODES.has(answer.error) ? answer.error : "COPY_FAILED");
  }
  const count = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0;
  if (!count(answer.copied) || !count(answer.changes) || !count(answer.processed)) throw new Error("COPY_FAILED");
  const nextCursor = typeof answer.nextCursor === "string" && answer.nextCursor !== "" ? answer.nextCursor : null;
  const skipped = Array.isArray(answer.skipped)
    ? answer.skipped.filter((key): key is string => typeof key === "string").slice(0, 1_000)
    : [];
  return {
    copied: answer.copied as number,
    changes: answer.changes as number,
    processed: answer.processed as number,
    nextCursor,
    skipped,
  };
}

/**
 * Mint a ticket for one page, hand it to the mover, and return the mover's
 * answer as it came: `null` when the request never got an answer (unreachable,
 * too slow, or not a 200), which each caller treats as a page that failed.
 * The ticket is dropped afterwards whatever happened; a spent one is gone
 * already.
 */
async function handToMover(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  page: TicketFor & { phase: TicketPhase; expectedCursor?: string },
  origin: string,
  options: { fetchImpl?: typeof fetch; env?: Record<string, string | undefined> },
): Promise<unknown> {
  const secret = (options.env ?? process.env)[GATEWAY_SECRET_ENV_VAR];
  if (!secret) return null;
  const ticket = randomOpaqueToken();
  const hashedTicket = await hashToken(ticket);
  await ctx.runMutation(internal.functions.storageMover.mintPage, {
    hashedTicket,
    workspaceId,
    ...(page.migrationId === undefined ? {} : { migrationId: page.migrationId }),
    ...(page.walkRunId === undefined ? {} : { walkRunId: page.walkRunId }),
    phase: page.phase,
    ...(page.expectedCursor === undefined ? {} : { expectedCursor: page.expectedCursor }),
    now: Date.now(),
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MOVER_PAGE_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await (options.fetchImpl ?? fetch)(`${origin}${MOVER_PAGE_PATH}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ticket }),
        signal: controller.signal,
        redirect: "manual",
      });
    } catch {
      return null;
    }
    if (response.status !== 200) return null;
    return (await response.json().catch(() => null)) ?? null;
  } finally {
    clearTimeout(timer);
    // Spent tickets are already gone; this drops one the mover never opened.
    await ctx.runMutation(internal.functions.storageMover.dropPage, { hashedTicket }).catch(() => undefined);
  }
}

/**
 * Run the migration's current page on the mover. `null` when the page was
 * already taken over (the row moved on before the mover opened it), which is
 * the same no-op a stale page is here. Throws one of the action's codes
 * otherwise; an unreachable mover is `COPY_FAILED`, retried like any page.
 */
export async function runMigrationPageOnMover(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  migration: Doc<"managedStorageMigrations">,
  origin: string,
  options: { fetchImpl?: typeof fetch; env?: Record<string, string | undefined> } = {},
): Promise<MigrationPageResult | null> {
  if (migration.phase === "count") throw new Error("COPY_FAILED");
  const body = await handToMover(
    ctx,
    workspaceId,
    { migrationId: migration._id, phase: migration.phase, expectedCursor: migration.cursor },
    origin,
    options,
  );
  if (body === null) throw new Error("COPY_FAILED");
  const result = readResult(body);
  return result === "stale" ? null : result;
}

export type WalkPagePhase = "seal" | "check" | "unseal" | "confirm";
export type WalkPageOutcome =
  | { kind: "done"; nextCursor: string | null; done: number }
  | { kind: "stale" }
  | { kind: "unanswered" }
  | { kind: "failed"; code: string };

/**
 * Run one page of the encryption walk on the mover.
 *
 * `unanswered` is the mover not answering at all, which is not the bucket's
 * fault: the walk tries the page again shortly rather than failing the
 * workspace (and with it the rollout). `failed` carries the walk's own code.
 */
export async function runWalkPageOnMover(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  walk: { runId: number; phase: WalkPagePhase; cursor?: string },
  origin: string,
  options: { fetchImpl?: typeof fetch; env?: Record<string, string | undefined> } = {},
): Promise<WalkPageOutcome> {
  const body = await handToMover(
    ctx,
    workspaceId,
    { walkRunId: walk.runId, phase: walk.phase, expectedCursor: walk.cursor },
    origin,
    options,
  );
  if (body === null || typeof body !== "object") return { kind: "unanswered" };
  const answer = body as Record<string, unknown>;
  if (answer.ok !== true) {
    if (answer.error === "STALE") return { kind: "stale" };
    return { kind: "failed", code: typeof answer.error === "string" && WALK_CODE.test(answer.error) ? answer.error : "WALK_FAILED" };
  }
  const done = answer.done;
  if (answer.phase !== walk.phase || typeof done !== "number" || !Number.isInteger(done) || done < 0) {
    return { kind: "failed", code: "WALK_FAILED" };
  }
  const nextCursor = typeof answer.nextCursor === "string" && answer.nextCursor !== "" ? answer.nextCursor : null;
  return { kind: "done", nextCursor, done };
}
