/**
 * /gateway/binding: the owner's switch for search by meaning, and nothing of the old Vectorize index.
 *
 * A workspace's object answers search by meaning from its own index, so all the gateway needs from here is whether the
 * owner has it on (`meaningOn`). An index left over from before is never named to it, and no credential for one rides.
 */

import { describe, expect, test } from "vitest";
import type { Id } from "../../_generated/dataModel";
import { FAKE_D1, TEST_GATEWAY_SECRET, gatewayPost, seedAppSecret, type TestConvex } from "../fixtures.helpers";
import { ACCESS_A, twoConnectedTenants } from "./fixtures.helpers";

/** The answer as the gateway's store takes it: the rules come from the workspace's object, never from Convex. */
/** The gateway opens a workspace only where it can reach its object; nothing in this file asks the object anything. */
const GATEWAY_ENV = { WORKSPACE_STORE: { idFromName: (name: string) => name, get: () => ({ fetch: async () => Response.json({}) }) } };
const withObjectRules = (wire: string) => {
  const opened = JSON.parse(wire);
  return JSON.stringify({ ...opened, binding: { ...opened.binding, notesHome: "object" }, privacy: { etag: "fake", folders: [], notes: [] } });
};

async function configureD1(t: TestConvex): Promise<void> {
  await seedAppSecret(t, "SEARCH_D1_API_TOKEN", FAKE_D1.apiToken);
  await seedAppSecret(t, "SEARCH_D1_ACCOUNT_ID", FAKE_D1.accountId);
}

/** A meaning row, inserted directly so no provision is scheduled. */
async function seedMeaningIndex(
  t: TestConvex,
  workspaceId: Id<"workspaces">,
  options: {
    status?: "provisioning" | "backfilling" | "ready" | "failed" | "releasing";
    enabled?: boolean;
    indexName?: string | null;
  } = {},
): Promise<void> {
  const now = Date.now();
  await t.run(async (ctx) => {
    await ctx.db.insert("meaningIndexes", {
      workspaceId,
      enabled: options.enabled ?? true,
      enabledAt: now,
      status: options.status ?? "ready",
      ...(options.indexName === null ? {} : { indexName: options.indexName ?? `context-meaning-${workspaceId}` }),
      createdAt: now,
      updatedAt: now,
    });
  });
}

async function bindingText(t: TestConvex, expectedWorkspaceId: Id<"workspaces"> | null): Promise<string> {
  return await (await gatewayPost(t, "/gateway/binding", { accessToken: ACCESS_A, expectedWorkspaceId })).text();
}

describe("/gateway/binding — the meaning index", () => {
  test("an old index is never handed out, whatever its state", async () => {
    const { t, aliceWs } = await twoConnectedTenants();
    await configureD1(t);
    await seedMeaningIndex(t, aliceWs, { status: "provisioning", indexName: "context-meaning-alice" });
    const states: Array<{ status?: "provisioning" | "backfilling" | "ready" | "failed" | "releasing"; enabled?: boolean; indexName?: string | null }> = [
      { status: "provisioning" },
      { status: "failed" },
      { status: "releasing", enabled: false },
      { status: "ready", enabled: false },
      { status: "ready", indexName: null },
      { status: "ready" },
      { status: "backfilling" },
    ];
    for (const state of states) {
      await t.run(async (ctx) => {
        const row = await ctx.db
          .query("meaningIndexes")
          .withIndex("by_workspace", (q) => q.eq("workspaceId", aliceWs))
          .unique();
        await ctx.db.patch(row!._id, {
          status: state.status ?? "ready",
          enabled: state.enabled ?? true,
          indexName: state.indexName === null ? undefined : "context-meaning-alice",
        });
      });
      const text = await bindingText(t, aliceWs);
      expect(text, JSON.stringify(state)).not.toContain("meaningIndex");
      expect(text, JSON.stringify(state)).not.toContain("context-meaning-alice");
      expect(text, JSON.stringify(state)).not.toContain(FAKE_D1.apiToken);
    }
  });

  test("with no credential configured the binding still opens, and nothing else rides", async () => {
    const { t, aliceWs } = await twoConnectedTenants();
    await seedMeaningIndex(t, aliceWs);
    const body = JSON.parse(await bindingText(t, aliceWs)) as Record<string, unknown>;
    // `keyed` (every workspace is) rides beside the binding on every answer, and
    // the owner's switch (a bare `true`), and nothing else does: no meaning index, and no credential for one.
    expect(Object.keys(body).sort()).toEqual(["binding", "idLayout", "keyed", "meaningOn", "ownerTimeZone"]);
    expect(body.meaningOn).toBe(true);
    expect(body).not.toHaveProperty("meaningIndex");
  });

  test("the owner's switch rides apart from the index's health, and carries no credential", async () => {
    // @nora, 2026-11-02 to 11-04: a failed Vectorize row sent no `meaningIndex`, and the gateway asked no index at all,
    // its workspace object's own included. `meaningOn` says the owner's switch alone.
    const { t, aliceWs } = await twoConnectedTenants();
    await configureD1(t);
    await seedMeaningIndex(t, aliceWs, { status: "failed", indexName: "context-meaning-alice" });
    const text = await bindingText(t, aliceWs);
    const body = JSON.parse(text) as Record<string, unknown>;
    expect(body.meaningOn).toBe(true);
    expect(body).not.toHaveProperty("meaningIndex");
    expect(text).not.toContain(FAKE_D1.apiToken);
    expect(text).not.toContain("context-meaning-alice");
  });

  test("off, opted out, released or never turned on is no switch at all", async () => {
    const { t, aliceWs } = await twoConnectedTenants();
    await configureD1(t);
    expect(JSON.parse(await bindingText(t, aliceWs))).not.toHaveProperty("meaningOn");
    await seedMeaningIndex(t, aliceWs, { status: "ready" });
    const states: Array<{ status: "ready" | "releasing" | "off"; enabled: boolean; optedOut?: boolean }> = [
      { status: "ready", enabled: false },
      { status: "releasing", enabled: false, optedOut: true },
      { status: "off", enabled: false, optedOut: true },
      { status: "ready", enabled: true, optedOut: true },
    ];
    for (const state of states) {
      await t.run(async (ctx) => {
        const row = await ctx.db
          .query("meaningIndexes")
          .withIndex("by_workspace", (q) => q.eq("workspaceId", aliceWs))
          .unique();
        await ctx.db.patch(row!._id, state);
      });
      expect(JSON.parse(await bindingText(t, aliceWs)), JSON.stringify(state)).not.toHaveProperty("meaningOn");
    }
  });

  test("the gateway's store carries the switch, read out of the real response", async () => {
    const { t, aliceWs } = await twoConnectedTenants();
    await configureD1(t);
    await seedMeaningIndex(t, aliceWs, { status: "failed" });
    const wire = await bindingText(t, aliceWs);
    const { createControlPlane } = await import("../../../mcp/src/controlPlane.js");
    const { storeForSession } = await import("../../../mcp/src/session.js");
    const controlPlane = createControlPlane(
      { CONTROL_PLANE_URL: "https://control-plane.test", GATEWAY_SECRET: TEST_GATEWAY_SECRET },
      { fetchImpl: async () => new Response(withObjectRules(wire), { status: 200, headers: { "Content-Type": "application/json" } }) },
    );
    const store = (await storeForSession({ workspaceId: aliceWs, accessToken: ACCESS_A, scope: "private" }, GATEWAY_ENV, controlPlane)) as unknown as {
      meaningOn: boolean;
      meaningIndex: unknown;
    };
    expect(store.meaningOn).toBe(true);
    expect(store.meaningIndex).toBeNull();
  });

  test("a caller cannot read another tenant's switch or index by naming it", async () => {
    const { t, aliceWs, bobWs } = await twoConnectedTenants();
    await configureD1(t);
    await seedMeaningIndex(t, aliceWs, { indexName: "context-meaning-alice" });
    await seedMeaningIndex(t, bobWs, { indexName: "context-meaning-bob" });

    const text = await bindingText(t, bobWs);
    expect(JSON.parse(text)).toEqual({ binding: null });
    expect(text).not.toContain("context-meaning-bob");
    expect(text).not.toContain(FAKE_D1.apiToken);

    // Non-vacuity: alice's own call gets alice's own switch.
    const own = JSON.parse(await bindingText(t, aliceWs)) as { meaningOn?: boolean };
    expect(own.meaningOn).toBe(true);
  });

});

test("normal bindings retain the owner preference without a stale Vectorize target", async () => {
  const { t, aliceWs } = await twoConnectedTenants();
  await configureD1(t);
  await seedMeaningIndex(t, aliceWs, { status: "ready" });
  const body = JSON.parse(await bindingText(t, aliceWs));
  expect(body.meaningOn).toBe(true);
  expect(body).not.toHaveProperty("meaningIndex");
});
