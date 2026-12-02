/**
 * The splice scan (`functions/splicedScan.ts`, `lib/splicedScan/run.ts`), held to Reviewer's security review
 * (2026-12-02). End to end: the run's request to the gateway is answered by the gateway's real door
 * (`apps/mcp/src/scan/door.js`), which spends the ticket at this deployment's real `/gateway/scan/open` and reads
 * in-memory buckets.
 *
 * - only staff run it, once, never two calls at once, and each run is audited at its start and end;
 * - its own single-use tickets: a mover ticket opens nothing at the scan door, a scan ticket nothing at the mover's;
 * - the request names nothing but a ticket, and the answer is integers: totals and a histogram, no workspace id;
 * - a workspace whose page failed is counted as failed, never as clean.
 *
 * ## Sabotage record
 *
 * Stop deleting a scan ticket in `claimScan` fails "a scan ticket opens once". Serve `/gateway/scan/open` with the
 * mover's handler fails "a mover ticket opens nothing at the scan door" (and three more). Count a failed workspace
 * into the "none" bucket fails "a page that fails counts the workspace as failed".
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { handleSplicedScan } from "../../mcp/src/scan/door.js";
import { hashToken, encryptSecret, requireKeyset } from "../functions/lib/crypto";
import { HISTOGRAM_BUCKETS, SCAN_COUNT_KEYS } from "../functions/lib/splicedScan/run";
import { CALL_BUDGET_MS, MIN_WORKSPACES, coverageOf } from "../functions/splicedScan";
import { TEST_GATEWAY_SECRET, createUser, createWorkspace, gatewayPost, setupTest } from "./fixtures.helpers";

const GATEWAY = "https://gateway.example.invalid";
const STAFF = "staff@example.invalid";
const SENTINEL = "SENTINEL-scan-7f3a";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const SPLICED_ACTIVITY = [
  "# Activity",
  "<!-- BEGIN CONTEXT ACTIVITY -->",
  `- **12:00** spliced <!--ctx {"at":"2026-12-01T1dware1:00Z","kind":"revised","paths":["inbox/${SENTINEL}.md"],"n":1}-->`,
  "<!-- END CONTEXT ACTIVITY -->",
  "",
].join("\n");

type T = ReturnType<typeof setupTest>;

/** A form response file, a meeting note and an inbox capture: what only the full scope counts. */
const OTHER_KINDS: Record<string, string> = {
  "notes/n-form.md": "<!-- context:form responses id=requests layout=table -->\n\n| title |\n|---|\n",
  "notes/n-meeting.md": "---\nmeeting-id: m-1\n---\n\n# A call\n",
  "notes/n-capture.md": "---\ncaptured: 2026-12-01T10:00:00Z\nsource: email\n---\n\n# A capture\n",
};

function memoryBucket(seed: Record<string, string>) {
  const keys = Object.keys(seed).sort();
  const calls: string[] = [];
  return {
    calls,
    async list({ cursor, limit }: { cursor?: string; limit: number }) {
      calls.push("list");
      const from = cursor ? Number(cursor) : 0;
      const page = keys.slice(from, from + limit);
      const more = from + limit < keys.length;
      return { objects: page.map((key) => ({ key })), truncated: more, ...(more ? { cursor: String(from + limit) } : {}) };
    },
    async get(key: string) {
      calls.push("get");
      const text = seed[key];
      if (text === undefined) return null;
      const bytes = new TextEncoder().encode(text);
      return { arrayBuffer: async () => bytes.buffer.slice(0) };
    },
  };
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

/** Stand the gateway's door up behind `fetch`. Every other request is recorded, and must not happen. */
function doorBehindFetch(t: T, buckets: Record<string, ReturnType<typeof memoryBucket>>, options: { failBucket?: string } = {}) {
  const sent: { url: string; body: string; authorization: string | null }[] = [];
  const answers: string[] = [];
  const elsewhere: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (!String(url).startsWith(GATEWAY)) {
      elsewhere.push(String(url));
      throw new Error("the run reached something other than the gateway");
    }
    const headers = new Headers(init.headers);
    sent.push({ url: String(url), body: String(init.body), authorization: headers.get("authorization") });
    const response = await handleSplicedScan(new Request(String(url), { method: "POST", headers, body: init.body }), { GATEWAY_SECRET: TEST_GATEWAY_SECRET }, {
      controlPlane: {
        async openScanTicket(ticket: string) {
          const opened = await gatewayPost(t, "/gateway/scan/open", { ticket });
          if (opened.status !== 200) throw new Error("control plane unavailable");
          return ((await opened.json()) as { opened: object | null }).opened;
        },
      },
      buildStore: ((binding: { bucket: string }) => {
        if (binding.bucket === options.failBucket) throw new Error(`boom ${SENTINEL}`);
        return buckets[binding.bucket];
      }) as never,
    });
    answers.push(await response.clone().text());
    return response;
  });
  return { sent, answers, elsewhere };
}

const isIntegerRecord = (record: Record<string, unknown>) =>
  Object.values(record).every((value) => typeof value === "number" && Number.isInteger(value) && value >= 0);

describe("the splice scan", () => {
  test("every key its validators name is one Convex takes, or the deploy is refused", () => {
    // Convex refused production's push for a histogram keyed "0" (2026-12-02); convex-test does not check names.
    for (const key of [...HISTOGRAM_BUCKETS, ...SCAN_COUNT_KEYS]) expect(key).toMatch(/^[A-Za-z][A-Za-z0-9_]*$/);
  });

  test("staff run it once: totals and a histogram come back, the door saw only tickets, and it is audited", async () => {
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("ADMIN_EMAILS", STAFF);
    const t = setupTest();
    await createUser(t, STAFF);
    const hit = await workspaceWithBucket(t, "hit");
    const clean = await workspaceWithBucket(t, "clean");
    const buckets = {
      "bucket-hit": memoryBucket({ "notes/n-activity.md": SPLICED_ACTIVITY, [`notes/${SENTINEL}.md`]: `# ${SENTINEL}\n`, ...OTHER_KINDS }),
      "bucket-clean": memoryBucket({ "notes/n-1.md": "# plain\n" }),
    };
    const { sent, answers, elsewhere } = doorBehindFetch(t, buckets);

    const answer = await t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF });

    expect(elsewhere).toEqual([]);
    expect(sent.every((request) => request.url === `${GATEWAY}/internal/scan/spliced`)).toBe(true);
    expect(sent.every((request) => request.authorization === `Bearer ${TEST_GATEWAY_SECRET}`)).toBe(true);
    // The request names nothing: one opaque ticket.
    expect(sent.every((request) => JSON.stringify(Object.keys(JSON.parse(request.body))) === '["ticket"]')).toBe(true);
    // Nothing that names a workspace or a note came back from the door, or out of the run.
    for (const text of [...answers, JSON.stringify(answer)]) {
      expect(text).not.toContain(SENTINEL);
      expect(text).not.toContain(String(hit));
      expect(text).not.toContain(String(clean));
    }

    expect(answer).toMatchObject({ ok: true, done: true, workspacesScanned: 2, workspacesFailed: 0 });
    if (!answer.ok || !answer.done) throw new Error("unreachable");
    expect(Object.keys(answer).sort()).toEqual(["clean", "coverage", "done", "histogram", "ok", "totals", "workspacesFailed", "workspacesScanned"]);
    expect(answer.clean).toBe(false);
    expect(answer.coverage).toBe(
      "id-keyed notes only; activity.md only; form responses, meeting notes and captures not scanned; 0 workspaces failed and excluded; " +
        "0 sealed notes not opened; clean describes only what was scanned",
    );
    expect(Object.keys(answer.totals).sort()).toEqual([...SCAN_COUNT_KEYS].sort());
    expect(Object.keys(answer.histogram).sort()).toEqual([...HISTOGRAM_BUCKETS].sort());
    expect(isIntegerRecord(answer.totals) && isIntegerRecord(answer.histogram)).toBe(true);
    // The default scope is activity.md alone: a form, a meeting note and a capture are read past, never counted.
    expect(answer.totals).toMatchObject({ notesRead: 6, activityFiles: 1, activitySplicedLines: 1, formFiles: 0, meetingNotes: 0, captures: 0 });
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
    const buckets: Record<string, ReturnType<typeof memoryBucket>> = {};
    const total = 2 * MIN_WORKSPACES + 1;
    for (let index = 0; index < total; index += 1) {
      await workspaceWithBucket(t, `scan-many-${index}`);
      buckets[`bucket-scan-many-${index}`] = memoryBucket({ "notes/a.md": SPLICED_ACTIVITY });
    }
    doorBehindFetch(t, buckets);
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
    const buckets: Record<string, ReturnType<typeof memoryBucket>> = {};
    for (let index = 0; index < 3; index += 1) {
      await workspaceWithBucket(t, `scan-slow-${index}`);
      buckets[`bucket-scan-slow-${index}`] = memoryBucket({ "notes/a.md": SPLICED_ACTIVITY });
    }
    doorBehindFetch(t, buckets);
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
    doorBehindFetch(t, { "bucket-again": memoryBucket({ "notes/a.md": SPLICED_ACTIVITY }) });
    const read = (operatorEmail: string) => t.query(internal.functions.splicedScan.result, { operatorEmail });
    expect(await read(STAFF)).toEqual({ ok: false, error: "NOT_DONE" });
    const answer = await t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF });
    expect(answer).toMatchObject({ ok: true, done: true });
    // The call that finished the run may lose its answer to the CLI's five minutes: the same answer is read back.
    expect(await read(STAFF)).toEqual(answer);
    expect(await read("someone@example.invalid")).toEqual({ ok: false, error: "NOT_STAFF" });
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
    const lease = await t.mutation(internal.functions.splicedScan.leaseRun, { operatorEmail: STAFF, scope: "full", now: Date.now() });
    if (!lease.ok) throw new Error("unreachable");
    vi.stubEnv("SPLICED_SCAN_FULL", "");
    const zero = Object.fromEntries(SCAN_COUNT_KEYS.map((key) => [key, 0]));
    const bars = Object.fromEntries(HISTOGRAM_BUCKETS.map((key) => [key, 0]));
    // The later pages of such a call were refused at the door: counted, they would read as failed workspaces.
    await expect(
      t.mutation(internal.functions.splicedScan.recordProgress, {
        runId: lease.runId,
        after: 1,
        scanned: 0,
        failed: 2,
        totals: zero as never,
        histogram: bars as never,
        finished: true,
        now: Date.now(),
      }),
    ).rejects.toThrow(/FULL_NOT_ALLOWED/);
    const [row] = await t.run((ctx) => ctx.db.query("splicedScanRuns").collect());
    expect(row).toMatchObject({ status: "running", workspacesFailed: 0 });
  });

  test("a page that fails counts the workspace as failed, not clean, and its words stay in the gateway", async () => {
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("ADMIN_EMAILS", STAFF);
    const t = setupTest();
    await createUser(t, STAFF);
    await workspaceWithBucket(t, "broken");
    const { answers } = doorBehindFetch(t, {}, { failBucket: "bucket-broken" });
    const answer = await t.action(internal.functions.splicedScan.run, { operatorEmail: STAFF });
    expect(answer).toMatchObject({ ok: true, done: true, workspacesScanned: 0, workspacesFailed: 1 });
    if (!answer.ok || !answer.done) throw new Error("unreachable");
    expect(answer.histogram.none).toBe(0);
    // A workspace that was not looked at makes the run not clean, and the label says how many.
    expect(answer.clean).toBe(false);
    expect(answer.coverage).toMatch(/; 1 workspace failed and excluded; /);
    expect(answers.join("")).not.toContain(SENTINEL);
  });

  test("the full scope is refused until the deployment allows it, and then counts every kind", async () => {
    vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
    vi.stubEnv("ADMIN_EMAILS", STAFF);
    const t = setupTest();
    await createUser(t, STAFF);
    await workspaceWithBucket(t, "kinds");
    doorBehindFetch(t, { "bucket-kinds": memoryBucket({ "notes/n-activity.md": SPLICED_ACTIVITY, ...OTHER_KINDS }) });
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
});

describe("the scan's tickets", () => {
  async function minted(t: T, workspaceId: Id<"workspaces">, ticket: string, now = Date.now(), bindingOf = workspaceId, scope: "activity" | "full" = "activity") {
    const bindingId = (await t.run((ctx) => ctx.db.query("storageBindings").withIndex("by_workspace", (q) => q.eq("workspaceId", bindingOf)).unique()))!._id;
    await t.mutation(internal.functions.splicedScan.mintScan, { hashedTicket: await hashToken(ticket), workspaceId, bindingId, scope, now });
    await underWay(t, "running", scope);
  }
  /** The run a ticket is handed out for: the door opens storage only while one is running. */
  async function underWay(t: T, status: "running" | "done", scope: "activity" | "full" = "activity") {
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("splicedScanRuns").collect()) await ctx.db.delete(row._id);
      const actorUserId = await ctx.db.insert("users", { email: `actor-${status}@example.invalid` } as never);
      await ctx.db.insert("splicedScanRuns", {
        status,
        scope,
        actorUserId,
        startedAt: 1,
        heartbeatAt: 1,
        workspacesScanned: 0,
        workspacesFailed: 0,
        totals: {},
        histogram: {},
      });
    });
  }
  const open = async (t: T, ticket: string) => (await (await gatewayPost(t, "/gateway/scan/open", { ticket })).json()).opened;

  test("a scan ticket opens once, never after it expires, and answers that workspace's binding stamped with its id", async () => {
    const t = setupTest();
    const workspaceId = await workspaceWithBucket(t, "tickets");
    await minted(t, workspaceId, "good");
    const opened = await open(t, "good");
    expect(opened).toMatchObject({ workspaceId: String(workspaceId), cursor: null, binding: { workspaceId: String(workspaceId), bucket: "bucket-tickets" } });
    expect(Object.keys(opened).sort()).toEqual(["binding", "cursor", "managedEncryption", "scope", "workspaceId"]);
    expect(opened.scope).toBe("activity");
    expect(await open(t, "good")).toBeNull();
    await minted(t, workspaceId, "expired", Date.now() - 6 * 60_000);
    expect(await open(t, "expired")).toBeNull();
    expect(await open(t, "never-minted")).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("scanTickets").collect())).toEqual([]);
  });

  test("once the run is done, a ticket opens nothing: the route is off after the scan", async () => {
    const t = setupTest();
    const workspaceId = await workspaceWithBucket(t, "after-done");
    await minted(t, workspaceId, "late");
    await underWay(t, "done");
    expect(await open(t, "late")).toBeNull();
  });

  test("a ticket whose binding row belongs to another workspace opens nothing", async () => {
    const t = setupTest();
    const mine = await workspaceWithBucket(t, "row-mine");
    await workspaceWithBucket(t, "row-other");
    const other = (await t.run((ctx) => ctx.db.query("workspaces").collect())).find((row) => row._id !== mine && row.slug === "row-other")!._id;
    await minted(t, mine, "crossed-row", Date.now(), other);
    const response = await gatewayPost(t, "/gateway/scan/open", { ticket: "crossed-row" });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("bucket-row");
  });

  test("a full ticket opens nothing once the deployment no longer allows the full scope", async () => {
    const t = setupTest();
    const workspaceId = await workspaceWithBucket(t, "full-off");
    vi.stubEnv("SPLICED_SCAN_FULL", "on");
    await minted(t, workspaceId, "full-on", Date.now(), workspaceId, "full");
    expect((await open(t, "full-on")).scope).toBe("full");
    await minted(t, workspaceId, "full-then-off", Date.now(), workspaceId, "full");
    vi.stubEnv("SPLICED_SCAN_FULL", "");
    const response = await gatewayPost(t, "/gateway/scan/open", { ticket: "full-then-off" });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("bucket-full-off");
  });

  test("the door needs the gateway secret", async () => {
    const t = setupTest();
    expect((await gatewayPost(t, "/gateway/scan/open", { ticket: "x" }, { secret: null })).status).toBe(401);
    expect((await gatewayPost(t, "/gateway/scan/open", { ticket: "x" }, { secret: "wrong" })).status).toBe(401);
  });

  test("a mover ticket opens nothing at the scan door, and a scan ticket nothing at the mover's", async () => {
    const t = setupTest();
    const workspaceId = await workspaceWithBucket(t, "crossed");
    await t.run(async (ctx) =>
      ctx.db.insert("moverTickets", {
        hashedTicket: await hashToken("mover-ticket"),
        workspaceId,
        phase: "copy",
        createdAt: Date.now(),
        expiresAt: Date.now() + 5 * 60_000,
      }),
    );
    expect(await open(t, "mover-ticket")).toBeNull();
    expect(await t.run((ctx) => ctx.db.query("moverTickets").collect())).toHaveLength(1);

    await minted(t, workspaceId, "scan-ticket");
    const atMover = await (await gatewayPost(t, "/gateway/mover/open", { ticket: "scan-ticket" })).json();
    expect(atMover.page).toBeNull();
    for (const door of ["/gateway/jobs/open", "/gateway/tex-store/open"]) {
      const response = await gatewayPost(t, door, { ticket: "scan-ticket" });
      expect(JSON.stringify(await response.json().catch(() => null))).not.toContain("bucket-crossed");
    }
    // The scan ticket is still there: the other doors never touched it.
    expect(await t.run((ctx) => ctx.db.query("scanTickets").collect())).toHaveLength(1);
  });
});
