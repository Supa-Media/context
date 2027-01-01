/**
 * The saved workspace lists are retired (`lib/controlPlane/grantCacheRows.ts`): a session saves none and reads none, and
 * the ones left go when their token's time is up.
 */

import { sessionSaid } from "../tokenSession.helpers";
import { expect, test } from "vitest";
import { internal } from "../../_generated/api";
import { ACCESS_A, bodyOf, twoConnectedTenants } from "./fixtures.helpers";
import { } from "../fixtures.helpers";

test("a session saves no list", async () => {
  const { t } = await twoConnectedTenants();
  expect((await bodyOf(await sessionSaid(t, { accessToken: ACCESS_A }))).session).not.toBeNull();
  expect(await t.run(async (ctx) => ctx.db.query("grantResolveCache").collect())).toEqual([]);
});

test("the prune removes an expired row and a row saved before expiry was stored", async () => {
  const { t, aliceWs } = await twoConnectedTenants();
  const stale = "ab".repeat(32);
  const undated = "ef".repeat(32);
  const kept = "cd".repeat(32);
  await t.run(async (ctx) => {
    await ctx.db.insert("grantResolveCache", {
      hashedAccessToken: stale,
      fingerprint: "stale",
      workspaces: [],
      expiresAt: Date.now() - 1_000,
    });
    await ctx.db.insert("grantResolveCache", {
      hashedAccessToken: undated,
      fingerprint: "undated",
      workspaces: [],
    });
    await ctx.db.insert("grantResolveCache", {
      hashedAccessToken: kept,
      fingerprint: "kept",
      workspaces: [],
      expiresAt: Date.now() + 3_600_000,
    });
    for (const hashedAccessToken of [stale, undated, kept]) await ctx.db.insert("grantResolveCacheWorkspaces", { hashedAccessToken, workspaceId: aliceWs });
  });
  await t.mutation(internal.functions.controlPlane.pruneGrantResolveCache, {});
  const rows = await t.run(async (ctx) => ctx.db.query("grantResolveCache").collect());
  expect(rows.map((row) => row.hashedAccessToken)).toEqual([kept]);
  const links = await t.run(async (ctx) => ctx.db.query("grantResolveCacheWorkspaces").collect());
  expect(links.map((row) => row.hashedAccessToken)).toEqual([kept]);
});
