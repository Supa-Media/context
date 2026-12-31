/**
 * `resolveGrantByAccessToken` answers for the places its caller names and for no others
 * (`lib/controlPlane/liveGrants.ts` `placesForGrant`): each row is the one `/gateway/session` lists, names included.
 * That holds for every kind of grant in `withoutNames.test.ts`; here it is the registered query's own.
 *
 * The claims: only the rows asked for come back, exactly as listed; `null` is the grant's own; a workspace the grant
 * does not reach has no row; and a revoked, expired or no-longer-member grant is refused whatever is asked.
 *
 * Sabotage (checked 2026-12-31): skip the membership read in `onePlace` and "a workspace outside the set" fails.
 */

import { afterEach, expect, test, vi } from "vitest";
import { internal } from "../../_generated/api";
import { hashToken } from "../../functions/lib/crypto";
import { ACCESS_A, removeMembership, twoConnectedTenants } from "./fixtures.helpers";
import { MEL_TOKEN, TESS_TOKEN, migrate, pinnedWorld } from "../pinnedReaders.helpers";

vi.setConfig({ testTimeout: 60_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

for (const [who, accessToken] of [
  ["a real member of the pin", MEL_TOKEN],
  ["a pin reader", TESS_TOKEN],
] as const) {
  test(`${who}: each place asked for, exactly as the session lists it`, async () => {
    const w = await pinnedWorld();
    await migrate(w);
    const hashedAccessToken = await hashToken(accessToken);
    const full = (await w.t.query(internal.functions.controlPlane.resolveGatewaySession, { hashedAccessToken })).session!;
    const resolve = async (places: (string | null)[]) => await w.t.query(internal.functions.controlPlane.resolveGrantByAccessToken, { hashedAccessToken, places });
    expect(full.workspaces.length).toBeGreaterThan(1);
    expect(full.workspaces.find((row) => row.workspaceId === w.pinned)?.grantedNames?.length).toBeGreaterThan(0);
    for (const row of full.workspaces) expect(await resolve([row.workspaceId])).toEqual({ ...full, workspaces: [row] });
    expect((await resolve([null]))!.workspaces).toEqual(full.workspaces.filter((row) => row.workspaceId === full.workspaceId));
    expect((await resolve([]))!.workspaces).toEqual([]);
    expect((await resolve(full.workspaces.map((row) => row.workspaceId)))!.workspaces).toEqual(full.workspaces);
  });
}

test("ATTACK: a workspace outside the set has no row", async () => {
  const { t, bobWs } = await twoConnectedTenants();
  const answer = await t.query(internal.functions.controlPlane.resolveGrantByAccessToken, { hashedAccessToken: await hashToken(ACCESS_A), places: [bobWs, "not-an-id"] });
  expect(answer).not.toBeNull();
  expect(answer!.workspaces).toEqual([]);
});

test("a revoked, expired or no-longer-member grant is refused", async () => {
  const resolveFor = async (t: Awaited<ReturnType<typeof twoConnectedTenants>>["t"], place: string | null) =>
    await t.query(internal.functions.controlPlane.resolveGrantByAccessToken, {
      hashedAccessToken: await hashToken(ACCESS_A),
      places: [place],
    });

  const revoked = await twoConnectedTenants();
  expect(await resolveFor(revoked.t, null)).not.toBeNull();
  await revoked.t.run(async (ctx) => ctx.db.patch(revoked.grantA, { status: "revoked" }));
  expect(await resolveFor(revoked.t, null)).toBeNull();
  expect(await resolveFor(revoked.t, revoked.aliceWs)).toBeNull();

  const expired = await twoConnectedTenants();
  await expired.t.run(async (ctx) => ctx.db.patch(expired.grantA, { accessTokenExpiresAt: Date.now() - 1 }));
  expect(await resolveFor(expired.t, expired.aliceWs)).toBeNull();

  const removed = await twoConnectedTenants();
  await removeMembership(removed.t, removed.aliceWs, removed.alice);
  expect(await resolveFor(removed.t, removed.aliceWs)).toBeNull();
});

test("the binding route refuses a revoked token", async () => {
  const { t, grantA, aliceWs } = await twoConnectedTenants();
  const open = async () =>
    await t.action(internal.functions.controlPlane.openStorageBinding, {
      hashedAccessToken: await hashToken(ACCESS_A),
      expectedWorkspaceId: aliceWs,
    });
  expect((await open())?.binding.workspaceId).toBe(aliceWs);
  await t.run(async (ctx) => ctx.db.patch(grantA, { status: "revoked" }));
  expect(await open()).toBeNull();
});
