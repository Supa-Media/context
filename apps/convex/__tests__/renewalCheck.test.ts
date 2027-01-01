import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { addMember, createUser, createWorkspace, setupTest } from "./fixtures.helpers";

const facts = internal.functions.accessObjectsRows.workspaceFacts;
const hour = 3_600_000;

/** These are about somebody who is not on their object yet, which the stand-ins otherwise rule out (`standIn/door.helpers.ts`). */
beforeEach(() => void vi.stubEnv("NO_OBJECTS", "1"));
afterEach(() => void vi.unstubAllEnvs());

async function world() {
  const t = setupTest();
  const userId = await createUser(t, "person@example.invalid");
  const workspaceId = await createWorkspace(t, userId, "renewal-person", { kind: "personal" });
  const other = await createUser(t, "other@example.invalid");
  const shared = await createWorkspace(t, other, "renewal-shared", { kind: "shared" });
  await addMember(t, shared, userId, "editor");
  const grant = (clientId = "ordinary", owner = userId) => t.run(ctx => ctx.db.insert("oauthGrants", {
    workspaceId: shared, userId: owner, clientId, scopes: ["context:read"], status: "active",
    createdAt: Date.now() - 2 * hour, accessTokenExpiresAt: Date.now() - hour, hashedRefreshToken: "fixture",
  }));
  const check = (checkGrants: Id<"oauthGrants">[]) => t.query(facts, { workspaceId, checkGrants });
  return { t, userId, workspaceId, shared, other, grant, check };
}

test("the check follows the owner's personal home, independent of the grant's target workspace", async () => {
  const { t, workspaceId, userId, grant, check } = await world();
  const id = await grant();
  expect(await t.query(facts, { workspaceId })).toEqual({ personal: true, personId: userId });
  for (const home of ["convex", "dual", "object"] as const) {
    if (home !== "convex") await t.mutation(internal.functions.accessObjectsRows.recordAccess, { workspaceId, scope: "person", home, now: Date.now() });
    expect(await check([id])).toEqual({ personal: true, personId: userId, renewalCheck: { home, helpers: 0 } });
  }
});

test("counts only unexpired helper sessions and claimable tickets across the checked grants", async () => {
  const { t, grant, check, shared } = await world();
  const first = await grant();
  const second = await grant();
  const unrelated = await grant();
  await t.run(async ctx => {
    const now = Date.now();
    const helper = (parentGrantId: Id<"oauthGrants">, helperId: string, claimed: boolean, expiry: number, ticket: number) =>
      ctx.db.insert("botHelpers", {
        parentGrantId, helperId, workspaceId: shared, bot: "fixture", botName: "Fixture", name: "Helper", mail: "helper", note: "helper.md",
        ...(claimed ? { hashedAccessToken: helperId } : { hashedTicket: helperId }),
        createdAt: now - hour, expiresAt: now + expiry, ticketExpiresAt: now + ticket,
      });
    await helper(first, "active", true, hour, -hour);
    await helper(second, "pending", false, hour, hour);
    await helper(first, "lapsed", false, hour, -hour);
    await helper(second, "expired", true, -hour, -hour);
    await helper(unrelated, "elsewhere", true, hour, hour);
  });
  expect(await check([first, second])).toMatchObject({ renewalCheck: { home: "convex", helpers: 2 } });
});

test("a partial, ambiguous or ineligible batch never returns a check", async () => {
  const { t, grant, check, other, workspaceId } = await world();
  const id = await grant();
  for (const ids of [[], [id, id], Array(101).fill(id), [id, await grant("ordinary", other)],
    [await grant("context_texts")], [await grant("context_console")], [await grant("context_bot_runner_test")]]) {
    expect(await check(ids)).not.toHaveProperty("renewalCheck");
  }
  const changed = await grant();
  await t.run(ctx => ctx.db.patch(changed, { accessTokenExpiresAt: Date.now() + hour }));
  expect(await check([id, changed])).not.toHaveProperty("renewalCheck");
  await t.run(ctx => ctx.db.patch(changed, { status: "revoked", accessTokenExpiresAt: Date.now() - hour }));
  expect(await check([id, changed])).not.toHaveProperty("renewalCheck");
  await t.run(ctx => ctx.db.delete(changed));
  expect(await check([id, changed])).not.toHaveProperty("renewalCheck");
  await addMember(t, workspaceId, other, "owner");
  expect(await check([id])).not.toHaveProperty("renewalCheck");
});

test("a change between the listing and the ownership read keeps authority unknown", async () => {
  const { t, grant, workspaceId, shared } = await world();
  const id = await grant();
  const expiresAt = await t.run(async ctx => (await ctx.db.get("oauthGrants", id))!.accessTokenExpiresAt!);
  const observed = { clientId: "ordinary", workspaceId: shared, scopes: ["context:read"], expiresAt };
  const read = (row: typeof observed) => t.query(facts, { workspaceId, checkGrants: [id], observed: [row] });
  expect(await read(observed)).toHaveProperty("renewalCheck");
  for (const change of [{ workspaceId }, { clientId: "changed" }, { scopes: ["changed"] }, { expiresAt: expiresAt - 1 }]) {
    expect(await read({ ...observed, ...change })).not.toHaveProperty("renewalCheck");
  }
});
