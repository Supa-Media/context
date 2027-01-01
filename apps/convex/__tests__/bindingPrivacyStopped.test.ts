/**
 * `/gateway/binding` sends no privacy rules (SUPA-93): they are the workspace object's. A gateway that says it holds
 * the object's rules is told to judge by them, and one that holds none gets none and fails closed.
 *
 * SABOTAGE (temporary local edit, reverted): answer `privacyFrom` whatever was sent → "one holding none" fails.
 */

import { describe, expect, test } from "vitest";
import type { Id } from "../_generated/dataModel";
import { managedBucketName } from "../functions/lib/managedStorage";
import { CLIENT_A, bodyOf, registerClient, seedConnectedClient, token } from "./controlPlane/fixtures.helpers";
import { createUser, createWorkspace, gatewayPost, seedStorageBinding, setupTest } from "./fixtures.helpers";
import { putOnObject } from "./treeCopyStop.helpers";

describe("the binding route", () => {
  async function connected(slug: string) {
    const t = setupTest();
    const user = await createUser(t, `${slug}@example.invalid`);
    const workspaceId = (await createWorkspace(t, user, slug)) as Id<"workspaces">;
    await seedStorageBinding(t, { workspaceId, boundBy: user, bucket: managedBucketName(workspaceId) });
    await registerClient(t, CLIENT_A);
    const accessToken = token(`${slug}_owner`);
    await seedConnectedClient(t, { workspaceId, userId: user, clientId: CLIENT_A, accessToken });
    const binding = async (held: boolean) =>
      await bodyOf(await gatewayPost(t, "/gateway/binding", { accessToken, expectedWorkspaceId: null, ...(held ? { privacyFromObject: true } : {}) }));
    return { t, workspaceId, binding };
  }

  test("a gateway holding the object's rules is told to judge by them; one holding none gets none", async () => {
    const { t, workspaceId, binding } = await connected("objectjudges");
    await putOnObject(t, workspaceId);
    const held = await binding(true);
    expect(held.binding).toBeTruthy();
    expect(held.privacy).toBeUndefined();
    expect(held.privacyFrom).toBe("object");
    const none = await binding(false);
    expect(none.privacy).toBeUndefined();
    expect(none.privacyFrom).toBeUndefined();
  });
});
