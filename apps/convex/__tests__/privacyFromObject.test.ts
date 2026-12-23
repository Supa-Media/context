/**
 * `/gateway/binding` leaves an object-home workspace's rules to the object (SUPA-93,
 * `docs/decisions/storage-and-credentials/privacy-from-the-object.md`): only when the gateway says it holds them
 * (`privacyFromObject`), the workspace is on its object, and `files.privacy-from-object` is on for it. Every other
 * request gets the rules rendered here, as before, so an older gateway, a bucket workspace and the flag off are
 * unchanged.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted:
 *  - `privacyFromObject` without the `objectHomeNow` check: "a workspace not on its object" fails.
 *  - `authority` skipping the render without `objectJudges`: "a gateway that did not say" fails.
 *  - `flagOnForEveryMember` ignoring a row set to `off`: "the flag off" fails.
 */

import { describe, expect, test } from "vitest";
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { createUser, createWorkspace, gatewayPost, seedStorageBinding, setupTest, type TestConvex } from "./fixtures.helpers";
import { managedBucketName } from "../functions/lib/managedStorage";
import { CLIENT_A, bodyOf, registerClient, seedConnectedClient, token } from "./controlPlane/fixtures.helpers";
import { putOnObject, stopTreeCopy } from "./treeCopyStop.helpers";
import { PRIVACY_FROM_OBJECT_FLAG } from "../functions/nodesPrivacy";

async function connected(t: TestConvex, slug: string) {
  const user = await createUser(t, `${slug}@example.invalid`);
  const workspaceId = (await createWorkspace(t, user, slug)) as Id<"workspaces">;
  await seedStorageBinding(t, { workspaceId, boundBy: user, bucket: managedBucketName(workspaceId) });
  await registerClient(t, CLIENT_A);
  const accessToken = token(`${slug}_owner`);
  await seedConnectedClient(t, { workspaceId, userId: user, clientId: CLIENT_A, accessToken });
  return { workspaceId, accessToken, user };
}

async function setFlag(t: TestConvex, mode: "everyone" | "off" | "people") {
  await t.run(async (ctx) => {
    const by = (await ctx.db.query("users").first())!._id;
    await ctx.db.insert("featureFlags", { flagId: PRIVACY_FROM_OBJECT_FLAG, mode, updatedAt: 1, updatedBy: by });
  });
}

async function binding(t: TestConvex, accessToken: string, privacyFromObject: boolean) {
  return await bodyOf(
    await gatewayPost(t, "/gateway/binding", { accessToken, expectedWorkspaceId: null, ...(privacyFromObject ? { privacyFromObject: true } : {}) }),
  );
}

describe("the binding route leaves an object-home workspace's rules to the object", () => {
  test("on its object, with the flag on and the gateway holding the rules: no rules rendered, privacyFrom object", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await connected(t, "objectjudges");
    await putOnObject(t, workspaceId);
    await setFlag(t, "everyone");
    const body = await binding(t, accessToken, true);
    expect(body.binding).toBeTruthy();
    expect(body.privacy).toBeUndefined();
    expect(body.privacyFrom).toBe("object");
    // The query itself answers the stand-in, never rules, for that ask.
    expect(await t.query(internal.functions.nodesPrivacy.authority, { workspaceId, objectJudges: true })).toEqual({ fromObject: true });
  });

  test("a gateway that did not say it holds the rules gets them rendered, as before", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await connected(t, "olderGateway".toLowerCase());
    await putOnObject(t, workspaceId);
    await setFlag(t, "everyone");
    const body = await binding(t, accessToken, false);
    expect(body.privacy).toMatchObject({ folders: expect.any(Array), notes: expect.any(Array) });
    expect(body.privacyFrom).toBeUndefined();
  });

  test("a workspace not on its object gets its rules rendered here", async () => {
    const t = setupTest();
    const { accessToken } = await connected(t, "onbucket");
    await setFlag(t, "everyone");
    const body = await binding(t, accessToken, true);
    expect(body.privacy).toMatchObject({ folders: expect.any(Array) });
    expect(body.privacyFrom).toBeUndefined();
  });

  test("the flag off, or on for people this workspace's member is not, renders the rules as before", async () => {
    for (const mode of ["off", "people"] as const) {
      const t = setupTest();
      const { workspaceId, accessToken } = await connected(t, `flag${mode}`);
      await putOnObject(t, workspaceId);
      await setFlag(t, mode);
      const body = await binding(t, accessToken, true);
      expect(body.privacy, mode).toMatchObject({ folders: expect.any(Array) });
      expect(body.privacyFrom, mode).toBeUndefined();
    }
    // No row at all: off for a workspace with no staff in it (the flag is staff-first in code).
    const t = setupTest();
    const { workspaceId, accessToken } = await connected(t, "flagabsent");
    await putOnObject(t, workspaceId);
    expect((await binding(t, accessToken, true)).privacyFrom).toBeUndefined();
  });

  test("a person named on the flag switches their own workspace", async () => {
    const t = setupTest();
    const { workspaceId, accessToken, user } = await connected(t, "flagnamed");
    await putOnObject(t, workspaceId);
    await setFlag(t, "people");
    await t.run(async (ctx) => {
      await ctx.db.insert("featureFlagPeople", { flagId: PRIVACY_FROM_OBJECT_FLAG, userId: user as Id<"users">, addedAt: 1, addedBy: user as Id<"users"> });
    });
    expect((await binding(t, accessToken, true)).privacyFrom).toBe("object");
  });

  test("once the tree copy has stopped, a gateway holding the object's rules is told to judge by them; one holding none gets none (#1344)", async () => {
    const t = setupTest();
    const { workspaceId, accessToken } = await connected(t, "copystopped");
    await putOnObject(t, workspaceId);
    await setFlag(t, "off");
    await stopTreeCopy(t);
    const held = await binding(t, accessToken, true);
    expect(held.privacy).toBeUndefined();
    expect(held.privacyFrom).toBe("object");
    const none = await binding(t, accessToken, false);
    expect(none.privacy).toBeUndefined();
    expect(none.privacyFrom).toBeUndefined();
  });
});
