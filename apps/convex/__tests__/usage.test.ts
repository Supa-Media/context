/**
 * COUNTING WITHOUT RECORDING: the staff report (`admin.usageReport`) and `POST /gateway/usage`.
 *
 * The admin dashboard needs numbers, and the cheapest way to get them is an event log: one row per tool call, with the
 * path and the query on it, joined and grouped later. That is the design these tests exist to keep out. The product's
 * own counters are the gateway's Analytics Engine points, whose shape `apps/mcp/test/usageBatch.test.mjs` holds; the
 * days before 2027-01-02 are rows here. This file holds the two being added, and the route.
 *
 * Sabotage record (temporary local edits, reverted): see `usageCounts.test.ts` for the reads themselves.
 *  - `usageReportOf` taking the newer source alone: "adds the rows from before" fails.
 *  - the route without its secret: "it is behind the gateway secret" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { asUser, createUser, createWorkspace, gatewayPost, responseFingerprint, setupTest, TEST_GATEWAY_SECRET } from "./fixtures.helpers";
import { dayKey } from "../functions/lib/usage";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the staff report", () => {
  async function world() {
    const t = setupTest();
    vi.stubEnv("ADMIN_EMAILS", "staff@example.com");
    const staff = await createUser(t, "staff@example.com");
    const ada = await createUser(t, "ada@example.com");
    const alfa = await createWorkspace(t, ada, "alfa");
    const bravo = await createWorkspace(t, ada, "bravo");
    const today = dayKey(Date.now());
    const earlier = dayKey(Date.now() - 86_400_000);
    await t.run(async (ctx) => {
      const row = { metric: "mcp.tool_call", updatedAt: 1 };
      // One key split over two rows, as the old writer split it.
      await ctx.db.insert("usageDaily", { ...row, day: earlier, workspaceId: alfa, count: 40 });
      await ctx.db.insert("usageDaily", { ...row, day: earlier, workspaceId: alfa, shard: 3, count: 2 });
      await ctx.db.insert("usageDaily", { ...row, day: today, workspaceId: bravo, count: 5 });
      await ctx.db.insert("usageActiveDaily", { day: earlier, workspaceId: alfa, surface: "mcp", at: 1 });
      await ctx.db.insert("usageActiveDaily", { day: earlier, workspaceId: alfa, surface: "app", at: 1 });
      await ctx.db.insert("usageActiveDaily", { day: today, workspaceId: bravo, surface: "mcp", at: 1 });
      await ctx.db.insert("workspacePlans", { workspaceId: bravo, managedStorage: false, fastSearch: true, status: "active", createdAt: 1, updatedAt: 1 });
      await ctx.db.insert("workspacePlans", { workspaceId: alfa, managedStorage: false, fastSearch: true, status: "canceled", createdAt: 1, updatedAt: 1 });
    });
    const report = (days = 2) => asUser(t, staff).action(api.functions.admin.usageReport, { days });
    return { t, ada, alfa, bravo, today, earlier, report };
  }

  test("with no analytics, the rows from before are the whole answer", async () => {
    const { report } = await world();
    const out = await report();
    expect(out.series.find((s) => s.metric === "mcp.tool_call")).toMatchObject({ points: [{ count: 42 }, { count: 5 }], total: 47 });
    expect(out.activeContexts.points.map((p) => p.count)).toEqual([1, 1]);
    expect(out.activeContexts.distinctInWindow).toBe(2);
  });

  test("adds the rows from before to the points since, and counts a workspace in both once", async () => {
    const { alfa, bravo, today, report } = await world();
    vi.stubEnv("CLOUDFLARE_ANALYTICS_TOKEN", "t");
    vi.stubEnv("CLOUDFLARE_ANALYTICS_ACCOUNT_ID", "0".repeat(32));
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const query = String(init.body);
      asked.push(query);
      const day = `${today} 00:00:00`;
      const data = query.startsWith("SELECT index1")
        ? [{ workspace: alfa }, { workspace: bravo }]
        : query.startsWith("SELECT blob1")
          ? [{ family: "claude", day, n0: 0, n1: 0, n2: 3 }]
          : [{ day, active: 2, n0: "7", n1: 0, n2: 0, n3: 0 }];
      return new Response(JSON.stringify({ data }));
    });
    const out = await report();
    expect(out.series.find((s) => s.metric === "mcp.tool_call")?.points.map((p) => p.count)).toEqual([42, 12]);
    expect(out.series.find((s) => s.metric === "mcp.calls.claude")?.total).toBe(3);
    expect(out.activeContexts.points.map((p) => p.count)).toEqual([1, 2]);
    expect(out.activeContexts.distinctInWindow).toBe(2);
    // The totals by client family are asked of the paying workspace alone.
    expect(asked.find((query) => query.startsWith("SELECT blob1"))).toContain(`AND index1 IN ('${bravo}') `);
  });

  test("a refusal is an error, never a quiet day", async () => {
    const { report } = await world();
    vi.stubEnv("CLOUDFLARE_ANALYTICS_TOKEN", "t");
    vi.stubEnv("CLOUDFLARE_ANALYTICS_ACCOUNT_ID", "0".repeat(32));
    vi.stubGlobal("fetch", async () => new Response("no", { status: 403 }));
    await expect(report()).rejects.toThrow();
  });

  test("staff only, before anything is asked", async () => {
    const { t, ada } = await world();
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    await expect(asUser(t, ada).action(api.functions.admin.usageReport, {})).rejects.toThrow();
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe("the gateway's reporting route", () => {
  test("it is behind the gateway secret", async () => {
    const t = setupTest();
    process.env.GATEWAY_SECRET = TEST_GATEWAY_SECRET;
    const body = { hourly: [] };

    const noHeader = await gatewayPost(t, "/gateway/usage", body, {
      secret: null,
    });
    const wrongSecret = await gatewayPost(t, "/gateway/usage", body, {
      secret: "not-the-secret",
    });
    expect(noHeader.status).toBe(401);
    expect(wrongSecret.status).toBe(401);
    // The same refusal for both, byte for byte — "no header" and "wrong
    // secret" are one answer everywhere else on this router and are here too.
    expect(await responseFingerprint(noHeader)).toBe(
      await responseFingerprint(wrongSecret),
    );
    expect(await t.run((ctx) => ctx.db.query("usageHourly").collect())).toEqual([]);
  });

  test("a malformed body is answered 200 and stores nothing", async () => {
    const t = setupTest();
    process.env.GATEWAY_SECRET = TEST_GATEWAY_SECRET;

    for (const body of [
      {},
      { hourly: "not-an-array" },
      { hourly: [null, 42, "x", {}] },
      { hourly: [{ metric: "mcp.tool_call", workspaceId: "not-an-id" }] },
    ]) {
      const response = await gatewayPost(t, "/gateway/usage", body);
      // A counter must never be the reason a tool call is retried, so even the
      // invalid-id case — which the mutation's validator rejects — comes back
      // as a successful no-op rather than an error the gateway would surface.
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ applied: 0 });
    }
    expect(await t.run((ctx) => ctx.db.query("usageHourly").collect())).toEqual([]);
  });
});
