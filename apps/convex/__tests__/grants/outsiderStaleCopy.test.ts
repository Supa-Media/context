/**
 * An outsider's grant is never granted from a stopped copy (SUPA-93, unguarded `copyStale` readers).
 *
 * `authorizeGrant` and `visibleGrantedPaths` (`functions/lib/grants/outsider.ts`) derive an outsider's reach from
 * Convex's rows and `nodes` copy. Once the copy has stopped for a workspace on its object (`copyStale`), those rows are
 * the stale side: both refuse instead of serving a grant the copy still names or hiding a removal.
 *
 * `guestViewOf` and `outsiderGrantsFor` still read the copy as candidates on purpose: Shared with me narrows each
 * candidate against the workspace object (`sharedWithMeNow.ts`, pinned by `sharedWithMeNow.test.ts`), and a granted
 * read for a workspace on its object is decided by the object (`lib/grants/fromObject.ts` `resolveGrant`). The callers
 * that do not ask the object refuse a stopped copy themselves: `authorizeGrant` (`noteLinks.target`, granted reads),
 * `visibleGrantedPaths` (granted folder listing), `textGroupReach`'s personal room and `reports/target.ts`'s grant
 * case. The personal-room guard is pinned in `textGroupRuleA.test.ts` and the report-target guard
 * in `grantReportBlock.test.ts`.
 *
 * Sabotage (run by hand, each must fail a test here):
 *  - drop the `copyStale` check in `authorizeGrant`: "a stopped copy refuses the grant the copy still names" fails;
 *  - drop the `copyStale` check in `visibleGrantedPaths`: the visible-paths assertions fail;
 *  - answer `copyStale` true for a workspace not on its object: the last test fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../../_generated/api";
import type { QueryCtx } from "../../_generated/server";
import { authorizeGrant, guestViewOf, visibleGrantedPaths } from "../../functions/lib/grants/outsider";
import { copyStale } from "../../functions/lib/nodes/treeCopyStop";
import { asUser } from "../fixtures.helpers";
import { putOnObject } from "../treeCopyStop.helpers";
import { PLAN, grantUser, noteIdOf, world, type World } from "./outsider.helpers";

vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
  vi.unstubAllGlobals();
});

const viewOf = (w: World) =>
  w.t.run(async (ctx) => (await guestViewOf(ctx as unknown as QueryCtx, w.kola, w.ws)) !== null);
const grantOf = async (w: World) => {
  const noteId = await noteIdOf(w, PLAN);
  return await w.t.run(async (ctx) => await authorizeGrant(ctx as unknown as QueryCtx, { userId: w.kola, workspaceId: w.ws, noteId }));
};
const visible = (w: World) =>
  w.t.run(async (ctx) => await visibleGrantedPaths(ctx as unknown as QueryCtx, { userId: w.kola, workspaceId: w.ws, paths: [PLAN] }));
const targetOf = async (w: World) => await asUser(w.t, w.kola).query(api.functions.noteLinks.target, { slug: "acme", path: PLAN });

describe("an outsider grant when the copy is stopped", () => {
  test("a stopped copy refuses the grant the copy still names", async () => {
    const w = await world();
    await grantUser(w, PLAN, w.kola);
    await putOnObject(w.t, w.ws);

    expect(await w.t.run((ctx) => copyStale(ctx, w.ws))).toBe(true);
    expect(await grantOf(w)).toBeNull();
    expect(await visible(w)).toEqual([]);
    expect(await targetOf(w)).toEqual({ kind: "none" });
    // A member still opens their note in the console: the membership answer never reads the copy.
    expect(await asUser(w.t, w.bob).query(api.functions.noteLinks.target, { slug: "acme", path: PLAN })).toEqual({ kind: "member" });
  });

  test("a workspace not on its object reads its own rows", async () => {
    const w = await world();
    await grantUser(w, PLAN, w.kola);

    expect(await w.t.run((ctx) => copyStale(ctx, w.ws))).toBe(false);
    expect(await viewOf(w)).toBe(true);
    expect(await grantOf(w)).toMatchObject({ path: PLAN, kind: "file" });
    expect(await visible(w)).toEqual([PLAN]);
    expect(await targetOf(w)).toEqual({ kind: "granted", workspaceId: w.ws, path: PLAN });
  });
});
