/**
 * The splice scan's run (`functions/splicedScan.ts`, `lib/splicedScan/run.ts`), held to Reviewer's security review
 * (2026-12-02). The gateway's door and the control plane's `/gateway/scan/open` were removed after the one run
 * (Architect, 2026-12-02), so the run's requests are answered here by a stand-in door behind `fetch`: it spends the
 * ticket the run minted (a `scanTickets` row) and answers the counts each workspace's bucket is given.
 *
 * - only staff run it, once, never two calls at once, and each run is audited at its start and end;
 * - the request names nothing but a ticket, and the answer is integers: totals and a histogram, no workspace id;
 * - a workspace whose page failed is counted as failed, never as clean, with a reason code, and only the done answer
 *   says why (counts per reason) and which (ids, which the workflow prints only sealed).
 *
 * ## Sabotage record
 *
 * Count a failed workspace into the "none" bucket fails "a page that fails counts the workspace as failed". Drop the
 * reason in `recordProgress` fails "each failed workspace is kept with its reason". Return `failedWorkspaceIds` from
 * a call that is not done fails "until the run is done, a call says how many and nothing else".
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { hashToken, encryptSecret, requireKeyset } from "../functions/lib/crypto";
import { FAILURE_REASONS, HISTOGRAM_BUCKETS, SCAN_COUNT_KEYS, type ScanCounts } from "../functions/lib/splicedScan/run";
import { CALL_BUDGET_MS, MIN_WORKSPACES, coverageOf } from "../functions/splicedScan";
import { TEST_GATEWAY_SECRET, createUser, createWorkspace, setupTest } from "./fixtures.helpers";

const GATEWAY = "https://gateway.example.invalid";
const STAFF = "staff@example.invalid";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

type T = ReturnType<typeof setupTest>;

/** What the stand-in door answers for one bucket: counts, a door failure code, or a status that is not 200. */
type Answer = Partial<ScanCounts> | { error: string } | { status: number };

function countsOf(partial: Partial<ScanCounts>): ScanCounts {
  return Object.fromEntries(SCAN_COUNT_KEYS.map((key) => [key, partial[key] ?? 0])) as ScanCounts;
}

async function workspaceWithBucket(t: T, slug: string) {
  const owner = await createUser(t, `${slug}@example.invalid`);
  const workspaceId = await createWorkspace(t, owner, slug);
  const encryptedSecretAccessKey = await encryptSecret("bucket-secret-not-real", requireKeyset(), { workspaceId });
  await t.run((ctx) =>
    ctx.db.insert("storageBindings", {
      workspaceId,
      provider: "r2",
      endpoint: "https://bucket-account.r2.cloudflarestorage.example",
      region: "auto",
      bucket: `bucket-${slug}`,
      accessKeyId: "bucket-token-id",
      encryptedSecretAccessKey,
      status: "connected",
      capabilities: { conditionalWrite: true },
      boundBy: owner,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
  return workspaceId;
}

/** A stand-in for the removed door, behind `fetch`. Every other request is recorded, and must not happen. */
function doorBehindFetch(t: T, answers: Record<string, Answer>) {
  const sent: { url: string; body: string; authorization: string | null }[] = [];
  const elsewhere: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (!String(url).startsWith(GATEWAY)) {
      elsewhere.push(String(url));
      throw new Error("the run reached something other than the gateway");
    }
    const headers = new Headers(init.headers);
    sent.push({ url: String(url), body: String(init.body), authorization: headers.get("authorization") });
    const { ticket } = JSON.parse(String(init.body)) as { ticket: string };
    const hashedTicket = await hashToken(ticket);
    const bucket = await t.run(async (ctx) => {
      const row = await ctx.db.query("scanTickets").withIndex("by_hashed_ticket", (q) => q.eq("hashedTicket", hashedTicket)).unique();
      if (row === null) return null;
      await ctx.db.delete(row._id);
      return (await ctx.db.get(row.bindingId))?.bucket ?? null;
    });
    const answer = bucket === null ? { error: "STALE" } : (answers[bucket] ?? { error: "SCAN_FAILED" });
    if ("status" in answer) return new Response("{}", { status: answer.status as number });
    if ("error" in answer) return Response.json({ ok: false, error: answer.error });
    return Response.json({ ok: true, counts: countsOf(answer as Partial<ScanCounts>), cursor: null });
  });
  return { sent, elsewhere };
}

const isIntegerRecord = (record: Record<string, unknown>) =>
  Object.values(record).every((value) => typeof value === "number" && Number.isInteger(value) && value >= 0);

describe("the splice scan", () => {
  test("every key its validators name is one Convex takes, or the deploy is refused", () => {
    // Convex refused production's push for a histogram keyed "0" (2026-12-02); convex-test does not check names.
    for (const key of [...HISTOGRAM_BUCKETS, ...SCAN_COUNT_KEYS, ...FAILURE_REASONS, "UNRECORDED"]) expect(key).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/);
  });

  test("staff run it once: totals and a histogram come back, the door saw only tickets, and it is audited", async () => {
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("ADMIN_EMAILS", STAFF);
    const t = setupTest();
    await createUser(t, STAFF);
    const hit = await workspaceWithBucket(t, "hit");
    const clean = await workspaceWithBucket(t, "clean");
    const { sent, elsewhere } = doorBehindFetch(t, {
      "bucket-hit": { notesRead: 5, activityFiles: 1, activitySplicedLines: 1 },
      "bucket-clean": { notesRead: 1 },
    });

    const answer = await t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF });

    expect(elsewhere).toEqual([]);
    expect(sent.every((request) => request.url === `${GATEWAY}/internal/scan/spliced`)).toBe(true);
    expect(sent.every((request) => request.authorization === `Bearer ${TEST_GATEWAY_SECRET}`)).toBe(true);
    // The request names nothing: one opaque ticket.
    expect(sent.every((request) => JSON.stringify(Object.keys(JSON.parse(request.body))) === '["ticket"]')).toBe(true);
    for (const request of sent) {
      expect(request.body).not.toContain(String(hit));
      expect(request.body).not.toContain(String(clean));
    }
    // Nothing that names a workspace came out of a run where none failed.
    expect(JSON.stringify(answer)).not.toContain(String(hit));
    expect(JSON.stringify(answer)).not.toContain(String(clean));

    expect(answer).toMatchObject({ ok: true, done: true, workspacesScanned: 2, workspacesFailed: 0, failedByReason: {}, failedWorkspaceIds: [] });
    if (!answer.ok || !answer.done) throw new Error("unreachable");
    expect(Object.keys(answer).sort()).toEqual([
      "clean",
      "coverage",
      "done",
      "failedByReason",
      "failedWorkspaceIds",
      "histogram",
      "ok",
      "totals",
      "workspacesFailed",
      "workspacesScanned",
    ]);
    expect(answer.clean).toBe(false);
    expect(answer.coverage).toBe(
      "id-keyed notes only; activity.md only; form responses, meeting notes and captures not scanned; 0 workspaces failed and excluded; " +
        "0 sealed notes not opened; clean describes only what was scanned",
    );
    expect(Object.keys(answer.totals).sort()).toEqual([...SCAN_COUNT_KEYS].sort());
    expect(Object.keys(answer.histogram).sort()).toEqual([...HISTOGRAM_BUCKETS].sort());
    expect(isIntegerRecord(answer.totals) && isIntegerRecord(answer.histogram)).toBe(true);
    expect(answer.totals).toMatchObject({ notesRead: 6, activityFiles: 1, activitySplicedLines: 1 });
    expect(answer.histogram).toEqual({ none: 1, one: 1, twoToFive: 0, sixToFifty: 0, overFifty: 0 });

    // Every ticket is gone, and the trail has a start and an end, naming no workspace.
    expect(await t.run((ctx) => ctx.db.query("scanTickets").collect())).toEqual([]);
    const audit = await t.run((ctx) => ctx.db.query("adminAuditEvents").collect());
    expect(audit.map((row) => [row.action, row.subject, row.actorEmail])).toEqual([
      ["scan.spliced", "start", STAFF],
      ["scan.spliced", "end", STAFF],
    ]);
    expect(JSON.stringify(audit)).not.toContain(String(hit));
    expect(audit[0]!.details).toMatchObject({ scope: "activity" });
    expect(audit[1]!.details).toMatchObject({ scope: "activity", workspacesFailed: 0, clean: false });

    // One run, ever.
    expect(await t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF })).toEqual({ ok: false, error: "ALREADY_RUN" });
  });

  test("a call takes at least 25 workspaces, says only how many until the run is done, and folds a short last batch in", async () => {
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("ADMIN_EMAILS", STAFF);
    const t = setupTest();
    await createUser(t, STAFF);
    const answers: Record<string, Answer> = {};
    const total = 2 * MIN_WORKSPACES + 1;
    for (let index = 0; index < total; index += 1) {
      await workspaceWithBucket(t, `scan-many-${index}`);
      answers[`bucket-scan-many-${index}`] = { notesRead: 1, activityFiles: 1, activitySplicedLines: 1 };
    }
    doorBehindFetch(t, answers);
    // Asking for one is asking for the floor: no call's answer, or the gap between two, is one workspace's counts.
    const first = await t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF, maxWorkspaces: 1 });
    expect(first).toEqual({ ok: true, done: false, workspacesScanned: MIN_WORKSPACES, workspacesFailed: 0 });
    // 26 are left, fewer than two floors: the last call takes them all rather than leave a batch of one.
    const last = await t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF, maxWorkspaces: 1 });
    expect(last).toMatchObject({ ok: true, done: true, workspacesScanned: total, totals: { activitySplicedLines: total } });
  });

  test("a call out of time answers after the workspace it is on, and the next carries on to the same totals", async () => {
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("ADMIN_EMAILS", STAFF);
    const t = setupTest();
    await createUser(t, STAFF);
    const answers: Record<string, Answer> = {};
    for (let index = 0; index < 3; index += 1) {
      await workspaceWithBucket(t, `scan-slow-${index}`);
      answers[`bucket-scan-slow-${index}`] = { notesRead: 1, activityFiles: 1, activitySplicedLines: 1 };
    }
    doorBehindFetch(t, answers);
    // Each workspace's page takes the whole budget: the clock moves on once the door has answered.
    const door = globalThis.fetch;
    const realNow = Date.now.bind(Date);
    let skew = 0;
    vi.spyOn(Date, "now").mockImplementation(() => realNow() + skew);
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const response = await door(url, init);
      skew += CALL_BUDGET_MS;
      return response;
    });
    // Convex ends an action at ten minutes; the budget leaves room for the workspace a call is on.
    expect(CALL_BUDGET_MS).toBeLessThanOrEqual(7 * 60_000);
    const call = () => t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF });
    try {
      // Out of time, a call still takes one workspace, so every call moves the run on.
      expect(await call()).toEqual({ ok: true, done: false, workspacesScanned: 1, workspacesFailed: 0 });
      expect(await call()).toEqual({ ok: true, done: false, workspacesScanned: 2, workspacesFailed: 0 });
      expect(await call()).toMatchObject({ ok: true, done: true, workspacesScanned: 3, workspacesFailed: 0, totals: { activitySplicedLines: 3 } });
    } finally {
      vi.restoreAllMocks();
    }
  });

  test("a finished run's answer can be read again by staff, and by no one before it is done", async () => {
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("ADMIN_EMAILS", STAFF);
    const t = setupTest();
    await createUser(t, STAFF);
    await createUser(t, "someone@example.invalid");
    await workspaceWithBucket(t, "again");
    await workspaceWithBucket(t, "again-broken");
    doorBehindFetch(t, { "bucket-again": { notesRead: 1, activitySplicedLines: 1 }, "bucket-again-broken": { error: "UNAVAILABLE" } });
    const read = (operatorEmail: string) => t.query(internal.functions.splicedScan.result, { operatorEmail });
    expect(await read(STAFF)).toEqual({ ok: false, error: "NOT_DONE" });
    const answer = await t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF });
    expect(answer).toMatchObject({ ok: true, done: true, workspacesFailed: 1, failedByReason: { UNAVAILABLE: 1 } });
    // The call that finished the run may lose its answer to the CLI's five minutes: the same answer is read back.
    expect(await read(STAFF)).toEqual(answer);
    expect(await read("someone@example.invalid")).toEqual({ ok: false, error: "NOT_STAFF" });
  });

  test("a run from before reasons were kept reads back its failures as unrecorded, with no ids", async () => {
    vi.stubEnv("ADMIN_EMAILS", STAFF);
    const t = setupTest();
    const actorUserId = await createUser(t, STAFF);
    await t.run((ctx) =>
      ctx.db.insert("splicedScanRuns", {
        status: "done",
        scope: "full",
        actorUserId,
        startedAt: 1,
        heartbeatAt: 0,
        finishedAt: 2,
        workspacesScanned: 3,
        workspacesFailed: 2,
        totals: {},
        histogram: {},
      }),
    );
    expect(await t.query(internal.functions.splicedScan.result, { operatorEmail: STAFF })).toMatchObject({
      ok: true,
      workspacesFailed: 2,
      failedByReason: { UNRECORDED: 2 },
      failedWorkspaceIds: [],
    });
  });

  test("no caller can shorten a call's budget", async () => {
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("ADMIN_EMAILS", STAFF);
    const t = setupTest();
    await createUser(t, STAFF);
    // An argument the function does not declare is refused, so the floor cannot be broken from the command line.
    await expect(t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF, budgetMs: 0 } as never)).rejects.toThrow();
  });

  test("a full call that ends after the flag is turned off counts nothing", async () => {
    vi.stubEnv("ADMIN_EMAILS", STAFF);
    vi.stubEnv("SPLICED_SCAN_FULL", "on");
    const t = setupTest();
    await createUser(t, STAFF);
    const failing = await workspaceWithBucket(t, "flag-off");
    const lease = await t.mutation(internal.functions.splicedScan.leaseRun, { operatorEmail: STAFF, scope: "full", now: Date.now() });
    if (!lease.ok) throw new Error("unreachable");
    vi.stubEnv("SPLICED_SCAN_FULL", "");
    const zero = Object.fromEntries(SCAN_COUNT_KEYS.map((key) => [key, 0]));
    const bars = Object.fromEntries(HISTOGRAM_BUCKETS.map((key) => [key, 0]));
    // The later pages of such a call were refused at the door: counted, they would read as failed workspaces.
    // That is how the first production run's 24 failures came about (12:30 PM ET, 2026-12-02).
    await expect(
      t.mutation(internal.functions.splicedScan.recordProgress, {
        runId: lease.runId,
        after: 1,
        scanned: 0,
        failures: [
          { workspaceId: failing, reason: "UNAVAILABLE" },
          { workspaceId: failing, reason: "UNAVAILABLE" },
        ],
        totals: zero as never,
        histogram: bars as never,
        finished: true,
        now: Date.now(),
      }),
    ).rejects.toThrow(/FULL_NOT_ALLOWED/);
    const [row] = await t.run((ctx) => ctx.db.query("splicedScanRuns").collect());
    expect(row).toMatchObject({ status: "running", workspacesFailed: 0 });
  });

  test("a page that fails counts the workspace as failed, not clean", async () => {
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("ADMIN_EMAILS", STAFF);
    const t = setupTest();
    await createUser(t, STAFF);
    await workspaceWithBucket(t, "broken");
    doorBehindFetch(t, { "bucket-broken": { error: "SCAN_FAILED" } });
    const answer = await t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF });
    expect(answer).toMatchObject({ ok: true, done: true, workspacesScanned: 0, workspacesFailed: 1 });
    if (!answer.ok || !answer.done) throw new Error("unreachable");
    expect(answer.histogram.none).toBe(0);
    // A workspace that was not looked at makes the run not clean, and the label says how many.
    expect(answer.clean).toBe(false);
    expect(answer.coverage).toMatch(/; 1 workspace failed and excluded; /);
  });

  test("each failed workspace is kept with its reason: counts per reason, and its id only in the done answer", async () => {
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("ADMIN_EMAILS", STAFF);
    const t = setupTest();
    await createUser(t, STAFF);
    const answers: Record<string, Answer> = {};
    const failing: Record<string, Answer> = {
      "fail-stale": { error: "STALE" },
      "fail-unavailable": { error: "UNAVAILABLE" },
      "fail-unknown-code": { error: "SOMETHING_ELSE" },
      "fail-status": { status: 502 },
    };
    const failedIds: Id<"workspaces">[] = [];
    for (const [slug, answer] of Object.entries(failing)) {
      failedIds.push(await workspaceWithBucket(t, slug));
      answers[`bucket-${slug}`] = answer;
    }
    // Enough that the run takes two calls: the first takes the floor, failures included.
    for (let index = 0; index < 2 * MIN_WORKSPACES; index += 1) {
      await workspaceWithBucket(t, `fine-${index}`);
      answers[`bucket-fine-${index}`] = { notesRead: 1 };
    }
    doorBehindFetch(t, answers);

    // Until the run is done, a call says how many and nothing else: no reason, no id.
    const first = await t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF });
    expect(first).toEqual({ ok: true, done: false, workspacesScanned: MIN_WORKSPACES - failedIds.length, workspacesFailed: failedIds.length });

    const done = await t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF });
    expect(done).toMatchObject({
      ok: true,
      done: true,
      workspacesFailed: 4,
      failedByReason: { STALE: 1, UNAVAILABLE: 1, BAD_ANSWER: 1, HTTP_STATUS: 1 },
    });
    if (!done.ok || !done.done) throw new Error("unreachable");
    expect([...done.failedWorkspaceIds].sort()).toEqual([...failedIds].sort());
    // The audit trail counts per reason and names no workspace.
    const audit = await t.run((ctx) => ctx.db.query("adminAuditEvents").collect());
    for (const id of failedIds) expect(JSON.stringify(audit)).not.toContain(String(id));
    expect(audit.at(-1)!.details).toMatchObject({ failedByReason: "BAD_ANSWER=1,HTTP_STATUS=1,STALE=1,UNAVAILABLE=1" });
  });

  test("a page the door never answers counts the workspace as failed for no response", async () => {
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("ADMIN_EMAILS", STAFF);
    const t = setupTest();
    await createUser(t, STAFF);
    await workspaceWithBucket(t, "silent");
    vi.stubGlobal("fetch", async () => {
      throw new Error("timed out");
    });
    const answer = await t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF });
    expect(answer).toMatchObject({ ok: true, done: true, workspacesFailed: 1, failedByReason: { NO_RESPONSE: 1 } });
    expect(await t.run((ctx) => ctx.db.query("scanTickets").collect())).toEqual([]);
  });

  test("the full scope is refused until the deployment allows it", async () => {
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("ADMIN_EMAILS", STAFF);
    const t = setupTest();
    await createUser(t, STAFF);
    await workspaceWithBucket(t, "kinds");
    doorBehindFetch(t, { "bucket-kinds": { activityFiles: 1, formFiles: 1, meetingNotes: 1, captures: 1 } });
    expect(await t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF, scope: "full" })).toEqual({ ok: false, error: "FULL_NOT_ALLOWED" });
    expect(await t.run((ctx) => ctx.db.query("splicedScanRuns").collect())).toEqual([]);
    vi.stubEnv("SPLICED_SCAN_FULL", "on");
    const answer = await t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF, scope: "full" });
    expect(answer).toMatchObject({ ok: true, done: true, totals: { activityFiles: 1, formFiles: 1, meetingNotes: 1, captures: 1 } });
    if (!answer.ok || !answer.done) throw new Error("unreachable");
    expect(answer.coverage).toMatch(/^id-keyed notes only; body splices in meeting notes and captures not counted/);
  });

  test("the coverage label names the sealed notes it never opened", () => {
    expect(coverageOf("activity", 0, 2)).toMatch(/; 2 sealed notes not opened; clean describes only what was scanned$/);
    expect(coverageOf("full", 1, 1)).toMatch(/; 1 workspace failed and excluded; 1 sealed note not opened; /);
  });

  test("only staff with an account may run it, and never two calls at once", async () => {
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("ADMIN_EMAILS", `${STAFF},no-account@example.invalid`);
    const t = setupTest();
    await createUser(t, STAFF);
    await createUser(t, "someone@example.invalid");
    const lease = (operatorEmail: string) => t.mutation(internal.functions.splicedScan.leaseRun, { operatorEmail, scope: "activity", now: Date.now() });
    expect(await lease("someone@example.invalid")).toEqual({ ok: false, error: "NOT_STAFF" });
    expect(await lease("no-account@example.invalid")).toEqual({ ok: false, error: "NOT_STAFF" });
    expect(await lease(STAFF)).toMatchObject({ ok: true });
    expect(await lease(STAFF)).toEqual({ ok: false, error: "IN_PROGRESS" });
    // A call that died lets the next one in once its lease runs out.
    const after = Date.now() + 16 * 60_000;
    // A run keeps its scope: a call asking for another is refused even once the lease is free.
    vi.stubEnv("SPLICED_SCAN_FULL", "on");
    expect(await t.mutation(internal.functions.splicedScan.leaseRun, { operatorEmail: STAFF, scope: "full", now: after })).toEqual({ ok: false, error: "SCOPE_MISMATCH" });
    const later = await t.mutation(internal.functions.splicedScan.leaseRun, { operatorEmail: STAFF, scope: "activity", now: after });
    expect(later).toMatchObject({ ok: true, scope: "activity" });
    expect(await t.run((ctx) => ctx.db.query("splicedScanRuns").collect())).toHaveLength(1);
  });

  test("the control plane no longer opens a scan ticket: the route is off after the scan", async () => {
    const t = setupTest();
    const workspaceId = await workspaceWithBucket(t, "route-off");
    const bindingId = (await t.run((ctx) => ctx.db.query("storageBindings").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).unique()))!._id;
    await t.mutation(internal.functions.splicedScan.mintScan, { hashedTicket: await hashToken("late"), workspaceId, bindingId, scope: "activity", now: Date.now() });
    const response = await t.fetch("/gateway/scan/open", {
      method: "POST",
      headers: { Authorization: `Bearer ${TEST_GATEWAY_SECRET}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ticket: "late" }),
    });
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("bucket-route-off");
  });
});
