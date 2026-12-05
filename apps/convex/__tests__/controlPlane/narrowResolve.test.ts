/**
 * `resolveGrantByAccessToken` with `namesOnlyFor` (`lib/controlPlane/liveGrants.ts` `ContextsOptions`): the binding
 * route keeps one row of the session, so only that row's `grantedNames` are read. Each row's names read that
 * workspace's whole access snapshot, and the pin's are read for every client, so reading them for rows that are
 * thrown away was most of what `/gateway/binding` read (2026-11-28, the Convex Usage page's 10.79 GB).
 *
 * The claims: the same rows in the same order with the same roles and kinds, the selected row exactly as a full
 * resolve gives it (a pin reader's guest names included), no names on any other row, a value outside the set adds
 * nothing, and a revoked, expired or no-longer-member grant is refused exactly as before.
 *
 * Sabotage: make `namesFor` in `contextsForGrant` answer `false` for every row and "the selected row" fails (and
 * `pinnedReaders.test.ts` "the binding hands the gateway a guest's rules"). Make it answer `true` for every row and
 * "no other row carries names" fails (both checked 2026-11-28).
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

type Row = { workspaceId: string; grantedNames?: string[] };
const withoutNames = (rows: Row[]) => rows.map(({ grantedNames: _names, ...rest }) => rest);

for (const [who, accessToken] of [
  ["a real member of the pin", MEL_TOKEN],
  ["a pin reader", TESS_TOKEN],
] as const) {
  test(`${who}: the same rows, the selected row exactly, and no other row carries names`, async () => {
    const w = await pinnedWorld();
    await migrate(w);
    const hashedAccessToken = await hashToken(accessToken);
    const resolve = (namesOnlyFor?: string | null) =>
      w.t.query(internal.functions.controlPlane.resolveGrantByAccessToken, {
        hashedAccessToken,
        ...(namesOnlyFor === undefined ? {} : { namesOnlyFor }),
      });
    const full = await resolve();
    expect(full).not.toBeNull();
    expect(full!.workspaces.length).toBeGreaterThan(1);
    // The pin's row holds names for both people, or this test proves nothing about skipping them.
    expect(full!.workspaces.find((row) => row.workspaceId === w.pinned)?.grantedNames?.length).toBeGreaterThan(0);

    for (const target of [...full!.workspaces.map((row) => row.workspaceId as string), null]) {
      const narrowed = await resolve(target);
      expect(narrowed).not.toBeNull();
      const { workspaces: fullRows, ...fullRest } = full!;
      const { workspaces: narrowRows, ...narrowRest } = narrowed!;
      expect(narrowRest).toEqual(fullRest);
      expect(withoutNames(narrowRows)).toEqual(withoutNames(fullRows));
      const selected = target ?? full!.workspaceId;
      expect(narrowRows.find((row) => row.workspaceId === selected)).toEqual(
        fullRows.find((row) => row.workspaceId === selected),
      );
      for (const row of narrowRows) {
        if (row.workspaceId !== selected) expect(row.grantedNames, `${row.slug} for ${String(target)}`).toBeUndefined();
      }
    }
  });
}

test("a workspace outside the set adds nothing", async () => {
  const { t, bobWs } = await twoConnectedTenants();
  const hashedAccessToken = await hashToken(ACCESS_A);
  const full = await t.query(internal.functions.controlPlane.resolveGrantByAccessToken, { hashedAccessToken });
  const narrowed = await t.query(internal.functions.controlPlane.resolveGrantByAccessToken, {
    hashedAccessToken,
    namesOnlyFor: bobWs,
  });
  expect(narrowed).not.toBeNull();
  expect(narrowed!.workspaces.some((row) => row.workspaceId === bobWs)).toBe(false);
  expect(withoutNames(narrowed!.workspaces)).toEqual(withoutNames(full!.workspaces));
});

test("a revoked, expired or no-longer-member grant is refused with namesOnlyFor", async () => {
  const resolveFor = async (t: Awaited<ReturnType<typeof twoConnectedTenants>>["t"], namesOnlyFor: string | null) =>
    await t.query(internal.functions.controlPlane.resolveGrantByAccessToken, {
      hashedAccessToken: await hashToken(ACCESS_A),
      namesOnlyFor,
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
