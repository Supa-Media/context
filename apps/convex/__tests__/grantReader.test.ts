import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { REVIEWER_EMAIL } from "../functions/lib/reviewerAccount";
import { createUser, createWorkspace, gatewayPost, setupTest } from "./fixtures.helpers";

/**
 * `grantReader.readerOf` (`functions/grantReader.ts`): the facts of the person reading through a grant, for the
 * workspace object that judges it (`apps/mcp/src/workspaceStore/grantView.js`). Proves: a grantee names its person,
 * their confirmed addresses and no unconfirmed one, whether they have blocked anybody and who, whether they are the
 * reserved reviewer, and whether the workspace asked about exists; an unknown account names nobody; and no gateway
 * route answers this (`/gateway/grant-reader` was removed, SUPA-93). By address, and what the arguments refuse:
 * `grantsParity.test.ts`.
 *
 * Sabotage record (each broken by hand, the named test failed, then restored):
 *  - `blocks: blocked.size > 0` → `blocks: false` → "a reader who blocked somebody says so, and names who".
 *  - `blocked: [...blocked].sort()` → `blocked: []` → the same test (SUPA-93 step 2: the object applies the block rule).
 *  - `reviewer` → `reviewer: false` → "the reserved reviewer is named as one".
 *  - `emails` → `emails: []` → "an account names its person and their confirmed address, with no blocks".
 *  - `workspace` → `workspace: true` → "a workspace id that names nothing says so, and a malformed one too".
 */

type T = ReturnType<typeof setupTest>;

const readerOf = async (t: T, userId: Id<"users">, workspaceId: string) =>
  await t.query(internal.functions.grantReader.readerOf, { grantee: { kind: "user", id: userId }, workspaceId });

async function adaAtHome() {
  const t = setupTest();
  const ada = await createUser(t, "ada@example.invalid");
  const home = await createWorkspace(t, ada, "ada", { kind: "personal" });
  return { t, ada, home };
}

describe("who reads through a grant", () => {
  test("an account names its person and their confirmed address, with no blocks", async () => {
    const { t, ada, home } = await adaAtHome();
    expect(await readerOf(t, ada, home)).toEqual({
      userId: ada, emails: ["ada@example.invalid"], blocks: false, blocked: [], reviewer: false, workspace: true,
    });
  });

  test("an address nobody confirmed is not named", async () => {
    const { t, ada, home } = await adaAtHome();
    await t.run(async (ctx) => ctx.db.patch(ada, { emailVerificationTime: undefined }));
    expect(await readerOf(t, ada, home)).toMatchObject({ userId: ada, emails: [] });
  });

  test("a reader who blocked somebody says so, and names who", async () => {
    const { t, ada, home } = await adaAtHome();
    const bo = await createUser(t, "bo@example.invalid");
    await t.run(async (ctx) => {
      const { insertBlock } = await import("../functions/lib/blocks");
      await insertBlock(ctx, ada, bo);
    });
    expect(await readerOf(t, ada, home)).toMatchObject({ userId: ada, blocks: true, blocked: [bo] });
    // The one blocked blocked nobody.
    expect(await readerOf(t, bo, home)).toMatchObject({ userId: bo, blocks: false, blocked: [] });
  });

  test("the reserved reviewer is named as one", async () => {
    const { t, home } = await adaAtHome();
    const reviewer = await createUser(t, REVIEWER_EMAIL);
    expect(await readerOf(t, reviewer, home)).toMatchObject({ userId: reviewer, reviewer: true });
  });

  test("a workspace id that names nothing says so, and a malformed one too", async () => {
    const { t, ada, home } = await adaAtHome();
    expect(await readerOf(t, ada, "not-a-workspace-id")).toMatchObject({ userId: ada, workspace: false });
    await t.run(async (ctx) => ctx.db.delete(home));
    expect(await readerOf(t, ada, home)).toMatchObject({ userId: ada, workspace: false });
  });

  test("an account that is gone names nobody", async () => {
    const { t, home } = await adaAtHome();
    const gone = await createUser(t, "gone@example.invalid");
    await t.run(async (ctx) => ctx.db.delete(gone));
    expect(await readerOf(t, gone, home)).toBeNull();
  });

  test("no gateway route answers this", async () => {
    const { t, home } = await adaAtHome();
    expect((await gatewayPost(t, "/gateway/grant-reader", { accessToken: "cat_fake-access-token-0001", workspaceId: home })).status).toBe(404);
  });
});
