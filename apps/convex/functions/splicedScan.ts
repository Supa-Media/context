/**
 * The splice scan: a one-time, audited, counts-only look across every workspace for notes the Dec 1 merge spliced.
 *
 * Until #151 and #154, a note the gateway rebuilt whole could be merged letter by letter with a write that landed
 * between its read and its write. Steve Jobs (2026-12-02) asked how many stored notes were hit, across `activity.md`,
 * form response files, meeting notes and inbox captures, private notes included and sealed ones never, with counts
 * only leaving the gateway. Reviewer's security review the same night set the shape:
 *
 * - run by staff from the command line, `npx convex run functions/splicedScan:run '{"operatorEmail": "…"}'`, never
 *   a public function; the address must be on the staff allowlist and is the audit trail's actor;
 * - one run, ever: a second is refused once the first is done, and two calls at once are refused by a lease;
 * - each call is bounded (`maxWorkspaces`, 25 to 100), and the next call carries on where it stopped; totals come
 *   back only once the run is done;
 * - each page of each workspace goes to the gateway's door (`apps/mcp/src/scan/door.js`) on its own single-use
 *   ticket from `scanTickets`, never `moverTickets`; the door reads the notes and answers integers;
 * - totals and a histogram of workspaces per bucket come back, never a row, an id or an ordinal per workspace;
 * - `scan.spliced` rows in `adminAuditEvents` at the start and the end.
 *
 * Finding out which workspaces were hit, or telling anyone, is a separate decision (Sayo, through Billy).
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { internalAction, internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { isAdminEmail } from "./lib/admin";
import { recordAdminAudit } from "./lib/adminFns/audit";
import { managedEncryptionOption } from "./lib/managedEncryptionFns/storeOption";
import type { S3GatewayCredential } from "./lib/storage/shapes";
import { storageMoverOrigin } from "./lib/storageMover";
import {
  HISTOGRAM_BUCKETS,
  SCAN_COUNT_KEYS,
  type ScanCounts,
  bucketOf,
  damageOf,
  emptyScanCounts,
  scanWorkspace,
} from "./lib/splicedScan/run";

/** A scan ticket lives this long: one page's round trip. */
const SCAN_TICKET_TTL_MS = 5 * 60_000;
/** A call holds the run this long; a call that died lets the next one in after it. */
const LEASE_MS = 15 * 60_000;
/**
 * A call scans at least this many workspaces (Reviewer, 2026-12-02), and nothing but how many it scanned comes back
 * until the run is done, so no call's answer, or the difference between two, is one workspace's counts.
 */
export const MIN_WORKSPACES = 25;
const MAX_WORKSPACES = 100;

const counts = v.object(Object.fromEntries(SCAN_COUNT_KEYS.map((key) => [key, v.number()])) as Record<(typeof SCAN_COUNT_KEYS)[number], ReturnType<typeof v.number>>);
type Histogram = Record<(typeof HISTOGRAM_BUCKETS)[number], number>;
type Opened = {
  workspaceId: Id<"workspaces">;
  binding: S3GatewayCredential & { workspaceId: Id<"workspaces"> };
  managedEncryption: { current: string; keys: Record<string, string> } | null;
  cursor: string | null;
};
type Lease = { ok: true; runId: Id<"splicedScanRuns">; after: number | null } | { ok: false; error: string };
type Progress = { workspacesScanned: number; workspacesFailed: number; totals: ScanCounts; histogram: Histogram };
type RunAnswer =
  | { ok: false; error: string }
  | { ok: true; done: false; workspacesScanned: number; workspacesFailed: number }
  | ({ ok: true; done: true } & Progress);

const histogram = v.object(Object.fromEntries(HISTOGRAM_BUCKETS.map((key) => [key, v.number()])) as Record<(typeof HISTOGRAM_BUCKETS)[number], ReturnType<typeof v.number>>);

/* ------------------------------- tickets ------------------------------- */

/** Store one page's ticket, hashed, and clear this workspace's expired ones. */
export const mintScan = internalMutation({
  args: {
    hashedTicket: v.string(),
    workspaceId: v.id("workspaces"),
    bindingId: v.id("storageBindings"),
    cursor: v.optional(v.string()),
    now: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const old = await ctx.db.query("scanTickets").withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId)).take(20);
    for (const row of old) if (row.expiresAt <= args.now) await ctx.db.delete(row._id);
    await ctx.db.insert("scanTickets", {
      hashedTicket: args.hashedTicket,
      workspaceId: args.workspaceId,
      bindingId: args.bindingId,
      purpose: "spliced_scan",
      ...(args.cursor === undefined ? {} : { cursor: args.cursor }),
      createdAt: args.now,
      expiresAt: args.now + SCAN_TICKET_TTL_MS,
    });
    return null;
  },
});

/** Spend a ticket: deleted on read, good or not, so it opens one page once. */
export const claimScan = internalMutation({
  args: { hashedTicket: v.string(), now: v.number() },
  returns: v.union(
    v.null(),
    v.object({ workspaceId: v.id("workspaces"), bindingId: v.id("storageBindings"), cursor: v.union(v.string(), v.null()) }),
  ),
  handler: async (ctx, args) => {
    const row = await ctx.db.query("scanTickets").withIndex("by_hashed_ticket", (q) => q.eq("hashedTicket", args.hashedTicket)).unique();
    if (row === null) return null;
    await ctx.db.delete(row._id);
    if (row.expiresAt <= args.now || row.purpose !== "spliced_scan") return null;
    return { workspaceId: row.workspaceId, bindingId: row.bindingId, cursor: row.cursor ?? null };
  },
});

/** Drop a ticket the door never spent. */
export const dropScan = internalMutation({
  args: { hashedTicket: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.query("scanTickets").withIndex("by_hashed_ticket", (q) => q.eq("hashedTicket", args.hashedTicket)).unique();
    if (row !== null) await ctx.db.delete(row._id);
    return null;
  },
});

/** The workspace a binding row belongs to, read off the row itself; `null` when the row is gone. */
export const bindingOwner = internalQuery({
  args: { bindingId: v.id("storageBindings") },
  returns: v.union(v.id("workspaces"), v.null()),
  handler: async (ctx, args) => (await ctx.db.get(args.bindingId))?.workspaceId ?? null,
});

/**
 * `/gateway/scan/open`: spend a scan ticket and open that one workspace's storage for the door. Everything comes off
 * the ticket; the request carries nothing else.
 *
 * The ticket names the binding row its page was handed out for, and that row must still belong to the ticket's
 * workspace (Reviewer, 2026-12-02): a row that is gone or names another workspace opens nothing. The binding goes to
 * the door stamped with the *row's* workspace, which the door checks against the ticket's before it builds a store.
 * The credential itself is opened for the ticket's workspace, the envelope's bound data, so a confused id is a
 * decrypt failure too. Reached only through that route.
 */
export const openScan = internalAction({
  args: { hashedTicket: v.string() },
  returns: v.any(),
  handler: async (ctx, args): Promise<Opened | null> => {
    const ticket: { workspaceId: Id<"workspaces">; bindingId: Id<"storageBindings">; cursor: string | null } | null =
      await ctx.runMutation(internal.functions.splicedScan.claimScan, { hashedTicket: args.hashedTicket, now: Date.now() });
    if (ticket === null) return null;
    const owner: Id<"workspaces"> | null = await ctx.runQuery(internal.functions.splicedScan.bindingOwner, { bindingId: ticket.bindingId });
    if (owner === null || owner !== ticket.workspaceId) throw new Error("MISMATCH");
    const binding: S3GatewayCredential | null = await ctx.runAction(internal.functions.storage.getBindingForGateway, { workspaceId: ticket.workspaceId });
    if (binding === null) throw new Error("UNAVAILABLE");
    const encryption = await managedEncryptionOption(ctx, ticket.workspaceId);
    return {
      workspaceId: ticket.workspaceId,
      binding: { ...binding, workspaceId: owner },
      managedEncryption: encryption === null ? null : { current: encryption.current, keys: encryption.keys },
      cursor: ticket.cursor,
    };
  },
});

/* --------------------------------- run --------------------------------- */

/** The workspaces with storage, in the order they were bound, after `after`. */
export const nextBindings = internalQuery({
  args: { after: v.optional(v.number()), limit: v.number() },
  returns: v.array(v.object({ workspaceId: v.id("workspaces"), bindingId: v.id("storageBindings"), boundAt: v.number() })),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("storageBindings")
      .withIndex("by_creation_time", (q) => (args.after === undefined ? q : q.gt("_creationTime", args.after)))
      .take(args.limit);
    return rows.map((row) => ({ workspaceId: row.workspaceId, bindingId: row._id, boundAt: row._creationTime }));
  },
});

/**
 * Take the run's lease for one call, starting the run on the first. Refused for an address not on the staff list,
 * once the run is done, and while another call holds the lease.
 */
export const leaseRun = internalMutation({
  args: { operatorEmail: v.string(), now: v.number() },
  returns: v.union(
    v.object({ ok: v.literal(true), runId: v.id("splicedScanRuns"), after: v.union(v.number(), v.null()) }),
    v.object({ ok: v.literal(false), error: v.string() }),
  ),
  handler: async (ctx, args) => {
    const email = args.operatorEmail.trim().toLowerCase();
    if (!isAdminEmail(email)) return { ok: false as const, error: "NOT_STAFF" };
    const user = await ctx.db.query("users").withIndex("by_email", (q) => q.eq("email", email)).unique();
    if (user === null) return { ok: false as const, error: "NOT_STAFF" };
    const done = await ctx.db.query("splicedScanRuns").withIndex("by_status", (q) => q.eq("status", "done")).first();
    if (done !== null) return { ok: false as const, error: "ALREADY_RUN" };
    const running = await ctx.db.query("splicedScanRuns").withIndex("by_status", (q) => q.eq("status", "running")).first();
    if (running !== null) {
      if (running.heartbeatAt + LEASE_MS > args.now) return { ok: false as const, error: "IN_PROGRESS" };
      await ctx.db.patch(running._id, { heartbeatAt: args.now });
      return { ok: true as const, runId: running._id, after: running.afterBoundAt ?? null };
    }
    const runId = await ctx.db.insert("splicedScanRuns", {
      status: "running",
      actorUserId: user._id,
      startedAt: args.now,
      heartbeatAt: args.now,
      workspacesScanned: 0,
      workspacesFailed: 0,
      totals: emptyScanCounts(),
      histogram: Object.fromEntries(HISTOGRAM_BUCKETS.map((key) => [key, 0])),
    });
    await recordAdminAudit(ctx, { userId: user._id, email }, "scan.spliced", "start", { at: args.now });
    return { ok: true as const, runId, after: null };
  },
});

/** Fold one call's work into the run and give the lease back; `finished` ends the run, audited. */
export const recordProgress = internalMutation({
  args: {
    runId: v.id("splicedScanRuns"),
    after: v.union(v.number(), v.null()),
    scanned: v.number(),
    failed: v.number(),
    totals: counts,
    histogram,
    finished: v.boolean(),
    now: v.number(),
  },
  returns: v.object({ workspacesScanned: v.number(), workspacesFailed: v.number(), totals: counts, histogram }),
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (run === null || run.status !== "running") throw new Error("RUN_GONE");
    const totals = { ...emptyScanCounts(), ...run.totals } as ScanCounts;
    for (const key of SCAN_COUNT_KEYS) totals[key] += args.totals[key];
    const bars = Object.fromEntries(HISTOGRAM_BUCKETS.map((key) => [key, (run.histogram[key] ?? 0) + args.histogram[key]])) as Record<(typeof HISTOGRAM_BUCKETS)[number], number>;
    const workspacesScanned = run.workspacesScanned + args.scanned;
    const workspacesFailed = run.workspacesFailed + args.failed;
    await ctx.db.patch(args.runId, {
      ...(args.after === null ? {} : { afterBoundAt: args.after }),
      workspacesScanned,
      workspacesFailed,
      totals,
      histogram: bars,
      // The lease is handed back: the next call may start at once.
      heartbeatAt: 0,
      ...(args.finished ? { status: "done" as const, finishedAt: args.now } : {}),
    });
    if (args.finished) {
      const user = await ctx.db.get(run.actorUserId);
      await recordAdminAudit(ctx, { userId: run.actorUserId, email: user?.email ?? "" }, "scan.spliced", "end", {
        workspacesScanned,
        workspacesFailed,
        damaged: damageOf(totals),
        durationMs: args.now - run.startedAt,
      });
    }
    return { workspacesScanned, workspacesFailed, totals, histogram: bars };
  },
});

/**
 * One bounded call of the scan. Answers whether the run is done and how many workspaces were scanned and failed, and,
 * once it is done, the totals and the histogram. Integers only.
 */
export const run = internalAction({
  args: { operatorEmail: v.string(), maxWorkspaces: v.optional(v.number()) },
  returns: v.union(
    v.object({ ok: v.literal(false), error: v.string() }),
    v.object({ ok: v.literal(true), done: v.literal(false), workspacesScanned: v.number(), workspacesFailed: v.number() }),
    v.object({ ok: v.literal(true), done: v.literal(true), workspacesScanned: v.number(), workspacesFailed: v.number(), totals: counts, histogram }),
  ),
  handler: async (ctx, args): Promise<RunAnswer> => {
    const origin = storageMoverOrigin();
    if (origin === null) return { ok: false as const, error: "NO_GATEWAY" };
    const lease: Lease = await ctx.runMutation(internal.functions.splicedScan.leaseRun, { operatorEmail: args.operatorEmail, now: Date.now() });
    if (!lease.ok) return lease;
    const limit = Math.max(MIN_WORKSPACES, Math.min(MAX_WORKSPACES, Math.floor(args.maxWorkspaces ?? MIN_WORKSPACES)));
    const bindings: Array<{ workspaceId: Id<"workspaces">; bindingId: Id<"storageBindings">; boundAt: number }> = await ctx.runQuery(internal.functions.splicedScan.nextBindings, {
      ...(lease.after === null ? {} : { after: lease.after }),
      limit,
    });
    const totals = emptyScanCounts();
    const bars = Object.fromEntries(HISTOGRAM_BUCKETS.map((key) => [key, 0])) as Histogram;
    let scanned = 0;
    let failed = 0;
    let after: number | null = null;
    for (const { workspaceId, bindingId, boundAt } of bindings) {
      const found = await scanWorkspace(ctx, workspaceId, bindingId, origin);
      if (found === null) failed += 1;
      else {
        scanned += 1;
        for (const key of SCAN_COUNT_KEYS) totals[key] += found[key];
        bars[bucketOf(damageOf(found))] += 1;
      }
      after = boundAt;
    }
    const progress: Progress = await ctx.runMutation(internal.functions.splicedScan.recordProgress, {
      runId: lease.runId,
      after,
      scanned,
      failed,
      totals,
      histogram: bars,
      finished: bindings.length < limit,
      now: Date.now(),
    });
    if (bindings.length >= limit) {
      return { ok: true as const, done: false as const, workspacesScanned: progress.workspacesScanned, workspacesFailed: progress.workspacesFailed };
    }
    return { ok: true as const, done: true as const, ...progress };
  },
});
