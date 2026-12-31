/**
 * `/gateway/binding`'s privacy rules (SUPA-93): a workspace not on its object gets Convex's; one on its object never does. A gateway that says it holds the
 * object's rules is told to judge by them, and one that holds none gets none and fails closed.
 *
 * SABOTAGE (temporary local edit, reverted): drop the `copyStale` check in `authority` → "stopped" fails; make it
 * return null always → "not on the object" fails.
 */

import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { managedBucketName } from "../functions/lib/managedStorage";
import { CLIENT_A, bodyOf, registerClient, seedConnectedClient, token } from "./controlPlane/fixtures.helpers";
import { copyTree, createUser, createWorkspace, gatewayPost, seedStorageBinding, setupTest } from "./fixtures.helpers";
import { putOnObject } from "./treeCopyStop.helpers";
import { fixture } from "./website.helpers";

async function ask(f: Awaited<ReturnType<typeof fixture>>) {
  const plain = await f.t.query(internal.functions.nodesPrivacy.authority, { workspaceId: f.workspaceId });
  const bound = await f.t
    .query(internal.functions.nodesPrivacy.authority, { workspaceId: f.workspaceId, failWhenCopyStopped: true })
    .catch(() => null);
  return { bound, plain };
}

describe("authority failWhenCopyStopped", { timeout: 60_000 }, () => {
  test("not on the object: answers exactly what authority does", async () => {
    const f = await fixture();
    await copyTree(f.t, f.workspaceId);
    const a = await ask(f);
    expect(a.bound).toEqual(a.plain);
  });

  test("on the object, no rules are sent (fail closed), authority itself is unchanged", async () => {
    const f = await fixture();
    await copyTree(f.t, f.workspaceId);
    await putOnObject(f.t, f.workspaceId);
    const a = await ask(f);
    expect(a.bound).toBeNull();
    expect(a.plain).not.toBeNull();
  });
});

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

  test("on its object, a gateway holding the object's rules is told to judge by them; one holding none gets none", async () => {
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

  test("a workspace not on its object gets its rules rendered here, whatever the gateway holds", async () => {
    const { binding } = await connected("onbucket");
    const body = await binding(true);
    expect(body.privacy).toMatchObject({ folders: expect.any(Array) });
    expect(body.privacyFrom).toBeUndefined();
  });
});
