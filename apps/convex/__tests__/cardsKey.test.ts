import { describe, expect, test } from "vitest";
import { grantOfRefresh, sessionSaid } from "./tokenSession.helpers";
import { api } from "../_generated/api";
import { addMember, asUser, captureError, createUser, createWorkspace, errorCode, setupTest } from "./fixtures.helpers";
import { hashToken } from "../functions/lib/crypto";
import { CARDS_CLIENT_ID } from "../functions/cardsKey";

/**
 * The card key (`functions/cardsKey.ts`): the grant the app leaves for its
 * Messages extension. The claims are that it is an ordinary grant (resolves on
 * the gateway's route, refreshes with rotation), one per phone, and only ever
 * for the person's own personal workspace.
 *
 * Sabotage record (applied, suite run, named test observed failing, reverted):
 *   The personal/owner check removed → "a shared workspace, or somebody
 *   else's, gets no key" fails.
 *   The reuse branch inserting instead of patching → "minting again on the
 *   same phone retires its old key" fails.
 *   `mintCardsKey` dropped from `DELIBERATE_REFRESH_MINTS` → the structure
 *   suite's credential-field guard fails on its `refreshtoken`.
 */

const DEVICE = "phone-0000-aaaa";

async function mint(t: ReturnType<typeof setupTest>, userId: Parameters<typeof asUser>[1], workspaceId: string, deviceId = DEVICE) {
  return await asUser(t, userId).action(api.functions.cardsKey.mintCardsKey, { workspaceId: workspaceId as never, deviceId });
}

async function resolves(t: ReturnType<typeof setupTest>, accessToken: string): Promise<boolean> {
  const response = await sessionSaid(t, { accessToken });
  return (JSON.parse(await response.text()) as { session: unknown }).session !== null;
}

/** Whether a refresh token is the live one of its grant. */
const refreshes = async (t: ReturnType<typeof setupTest>, refreshToken: string) => (await grantOfRefresh(t, await hashToken(refreshToken))) !== null;

describe("the card key", () => {
  test("its owner gets a read key the gateway resolves and the extension can refresh", async () => {
    const t = setupTest();
    const ownerId = await createUser(t, "owner@example.invalid");
    const workspaceId = await createWorkspace(t, ownerId, "nora");
    const key = await mint(t, ownerId, workspaceId);
    expect(key.clientId).toBe(CARDS_CLIENT_ID);
    expect(key.accessToken).toMatch(/^cat1\.[^.]+\.[A-Za-z0-9_-]{43}$/);
    expect(key.refreshToken).toMatch(/^crt1\.[^.]+\.[A-Za-z0-9_-]{43}$/);
    expect(key.scopes).not.toContain("context:write");
    expect(await resolves(t, key.accessToken)).toBe(true);

    expect(await refreshes(t, key.refreshToken)).toBe(true);
  });

  test("minting again on the same phone retires its old key; another phone keeps its own", async () => {
    const t = setupTest();
    const ownerId = await createUser(t, "owner@example.invalid");
    const workspaceId = await createWorkspace(t, ownerId, "nora");
    const first = await mint(t, ownerId, workspaceId);
    const other = await mint(t, ownerId, workspaceId, "phone-1111-bbbb");
    const second = await mint(t, ownerId, workspaceId);
    expect(await resolves(t, first.accessToken)).toBe(false);
    expect(await refreshes(t, first.refreshToken)).toBe(false);
    expect(await resolves(t, second.accessToken)).toBe(true);
    expect(await resolves(t, other.accessToken)).toBe(true);
  });

  test("a shared workspace, or somebody else's, gets no key", async () => {
    const t = setupTest();
    const ownerId = await createUser(t, "owner@example.invalid");
    const otherId = await createUser(t, "other@example.invalid");
    const shared = await createWorkspace(t, ownerId, "acme-proj", { kind: "shared" });
    const personal = await createWorkspace(t, ownerId, "nora");
    await addMember(t, shared, otherId, "editor");
    await createWorkspace(t, otherId, "omar");
    expect(errorCode(await captureError(() => mint(t, ownerId, shared)))).toBe("NOT_PERSONAL");
    expect(errorCode(await captureError(() => mint(t, otherId, shared)))).toBe("NOT_PERSONAL");
    expect(errorCode(await captureError(() => mint(t, otherId, personal)))).not.toBeUndefined();
  });

  test("a device id that is not one is refused", async () => {
    const t = setupTest();
    const ownerId = await createUser(t, "owner@example.invalid");
    const workspaceId = await createWorkspace(t, ownerId, "nora");
    for (const deviceId of ["", "short", "has spaces in it", "x".repeat(65)]) {
      expect(errorCode(await captureError(() => mint(t, ownerId, workspaceId, deviceId)))).toBe("INVALID_ARGUMENT");
    }
  });
});
