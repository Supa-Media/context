/**
 * A folder shared with a group or a person: who can then read it, and that the audit trail never tells a member the
 * name of a group they are not in (`functions/audit.ts` `MEMBER_VISIBLE_DETAIL_ACTIONS`). `visibility.folder` carries
 * the two tiers and stays member-visible; `access.list`, which names people and groups, is absent from that list.
 * The gate is per action, never per value, so a row's shape does not depend on its contents.
 *
 * What a member still learns: the row's action, actor and time are ungated, so "the owner changed who is on this
 * folder's list at 14:02" is visible, and it names nobody.
 */

import { ask, addGroupMember, createGroup } from "./standIn/uncalled.helpers";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal,
} from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { PRIVACY_KEY } from "../functions/lib/privacy";
// A workspace laid out before the numbers were dropped (2026-10-21): its folders keep them.
import { LEGACY_PARA_FOLDERS } from "../functions/lib/scaffold";
import { encryptSecret, requireKeyset } from "../functions/lib/crypto";
import { memoryS3, type MemoryS3 } from "./storeStub.helpers";
import {
  FAKE_STORAGE,
  type TestConvex,
  addMember,
  asUser,
  captureError,
  createUser,
  createWorkspace,
  setupTest,
  copyTree,
} from "./fixtures.helpers";
import { renderPrivacyManifestForFolders } from "./seededRules.helpers";
import { nodeAt as treeNodeAt } from "../functions/lib/nodes/paths";
import { listFolderAs } from "./listing.helpers";
import { setNamed } from "./rowAccess.helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

interface Fixture {
  t: TestConvex;
  owner: Id<"users">;
  insider: Id<"users">;
  outsider: Id<"users">;
  kola: Id<"users">;
  workspaceId: Id<"workspaces">;
  groupId: Id<"workspaceGroups">;
  groupName: string;
  backend: MemoryS3;
}

async function fixture(): Promise<Fixture> {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const insider = await createUser(t, "insider@example.invalid");
  const outsider = await createUser(t, "outsider@example.invalid");
  const kola = await createUser(t, "kola@example.invalid");

  const workspaceId = await createWorkspace(t, owner, "atlas", {
    kind: "shared",
    displayName: "Atlas",
  });
  await addMember(t, workspaceId, insider, "member", owner);
  await addMember(t, workspaceId, outsider, "member", owner);
  await addMember(t, workspaceId, kola, "member", owner);
  await createWorkspace(t, kola, "kola", { kind: "personal" });

  const group = await ask(asUser(t, owner), createGroup, {
    workspaceId,
    label: "leads",
  });
  await ask(asUser(t, owner), addGroupMember, {
    workspaceId,
    groupId: group.groupId,
    userId: insider,
  });

  const backend = memoryS3(FAKE_STORAGE.bucket);
  // A SHARED workspace scaffolds its folders `team`, so the folder starts
  // readable by everybody — which is what makes the narrowing below visible as
  // a narrowing rather than as a folder that was never shared.
  backend.seed(PRIVACY_KEY, renderPrivacyManifestForFolders(LEGACY_PARA_FOLDERS, "shared"));
  backend.seed("index.md", "# Atlas\n");
  backend.seed("2-areas/README.md", "# Areas\n");
  backend.seed("2-areas/hr.md", "# HR\n");
  vi.stubGlobal("fetch", backend.fetchImpl);

  const encryptedSecretAccessKey = await encryptSecret(
    FAKE_STORAGE.secretAccessKey,
    requireKeyset(),
    { workspaceId },
  );
  await t.run((ctx) =>
    ctx.db.insert("storageBindings", {
      workspaceId,
      provider: FAKE_STORAGE.provider,
      endpoint: FAKE_STORAGE.endpoint,
      region: FAKE_STORAGE.region,
      bucket: FAKE_STORAGE.bucket,
      accessKeyId: FAKE_STORAGE.accessKeyId,
      encryptedSecretAccessKey,
      capabilities: {
        conditionalWrite: true,
        conditionalCreate: true,
        conditionalDelete: true,
      },
      status: "connected" as const,
      lastVerifiedAt: Date.now(),
      boundBy: owner,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
  await copyTree(t, workspaceId);

  return {
    t,
    owner,
    insider,
    outsider,
    kola,
    workspaceId,
    groupId: group.groupId,
    groupName: group.name,
    backend,
  };
}

/**
 * The access grants written on the tree row at `path`, as the rows hold them (`nodeAccess`). Access lives on the
 * rows in this product, so a grant is read here rather than out of a manifest in the bucket.
 */
async function grantsAt(f: Fixture, path: string): Promise<{ groupId?: string; role: string }[]> {
  return await f.t.run(async (ctx) => {
    const row = await treeNodeAt(ctx.db, f.workspaceId, path);
    if (row === null) return [];
    const grants = await ctx.db
      .query("nodeAccess")
      .withIndex("by_node", (q) => q.eq("nodeId", row._id))
      .collect();
    return grants.map((grant) => ({ groupId: grant.granteeGroupId, role: grant.role }));
  });
}

async function listing(f: Fixture, who: Id<"users">, path: string): Promise<string[]> {
  const result = await listFolderAs(asUser(f.t, who), {
    workspaceId: f.workspaceId,
    path,
  });
  return result.entries.map((entry) => entry.name);
}

/* -------------------------------------------------------------------------- */
/*                        1. the folder route exists                          */
/* -------------------------------------------------------------------------- */

describe("a folder can be pointed at a group", () => {
  test("the rule lands in the manifest as the folder's default", async () => {
    const f = await fixture();
    await setNamed(f.t, {
      workspaceId: f.workspaceId,
      path: "2-areas",
      group: f.groupName,
    });
    // The rule is a grant on the folder's row, naming the group by id.
    expect(await grantsAt(f, "2-areas")).toEqual([{ groupId: f.groupId, role: "view" }]);
  });

  test("the people named can read it and the people not named cannot", async () => {
    const f = await fixture();
    // Before: a shared workspace scaffolds `team`, so both can see it.
    expect(await listing(f, f.insider, "2-areas")).toContain("hr.md");
    expect(await listing(f, f.outsider, "2-areas")).toContain("hr.md");

    await setNamed(f.t, {
      workspaceId: f.workspaceId,
      path: "2-areas",
      group: f.groupName,
    });

    expect(await listing(f, f.insider, "2-areas")).toContain("hr.md");
    expect(await listing(f, f.outsider, "2-areas")).toEqual([]);
  });

  test("a folder can be pointed at one person by their handle", async () => {
    const f = await fixture();
    await setNamed(f.t, {
      workspaceId: f.workspaceId,
      path: "2-areas",
      group: "kola",
    });
    expect(await listing(f, f.kola, "2-areas")).toContain("hr.md");
    expect(await listing(f, f.outsider, "2-areas")).toEqual([]);
  });

  test("a name this workspace cannot resolve is refused", async () => {
    const f = await fixture();
    const refused = await captureError(() =>
      setNamed(f.t, {
        workspaceId: f.workspaceId,
        path: "2-areas",
        group: "nobody-at-all",
      }),
    );
    expect(refused).toBeDefined();
    // And nothing was written on the way to refusing: no grant, and the folder is still team for everybody.
    expect(await grantsAt(f, "2-areas")).toEqual([]);
    expect(await listing(f, f.outsider, "2-areas")).toContain("hr.md");
  });
});

/* -------------------------------------------------------------------------- */
/*              2. and the name does not leak through the trail               */
/* -------------------------------------------------------------------------- */

/**
 * THE ATTACK: LEARN A GROUP'S NAME FROM THE AUDIT TRAIL.
 *
 * `listGroups` is owner-only. A member who could enumerate a context's groups
 * could work out the shape of what is being kept from them, which is the same
 * reason the note census is owner-only. Who was put on a folder's list, in its
 * member-visible details, would hand that back through a different door.
 */
describe("a folder's named audience is not published to every member", () => {
  /** What the workspace's object reports after it took the change (`objectAccessMirror.access`). */
  const changed = (f: Fixture, change: Record<string, unknown>) =>
    f.t.mutation(internal.functions.objectAccessMirror.access, {
      workspaceId: f.workspaceId,
      path: "2-areas",
      ...change,
    } as never);
  const listed = (f: Fixture) =>
    changed(f, { change: { actorUserId: f.owner, action: "access.list" }, added: [{ kind: "group", id: f.groupId, role: "view" }], removed: [] });
  const eventsFor = (f: Fixture, who: Id<"users">) =>
    asUser(f.t, who).query(api.functions.audit.listEvents, { workspaceId: f.workspaceId });

  test("a member sees that the list changed, and not who is on it", async () => {
    const f = await fixture();
    await listed(f);
    const events = await eventsFor(f, f.outsider);
    const row = events.find((event) => event.action === "access.list");
    // Still a row, so the trail has a hole rather than a lie.
    expect(row).toBeDefined();
    expect(row?.details).toBeUndefined();
    expect(JSON.stringify(events)).not.toContain(f.groupName);
    expect(JSON.stringify(events)).not.toContain(f.groupId);
  });

  test("the owner's own record keeps it", async () => {
    const f = await fixture();
    await listed(f);
    const row = (await eventsFor(f, f.owner)).find((event) => event.action === "access.list");
    expect(JSON.stringify(row?.details)).toContain(f.groupId);
  });

  test("an ordinary team/private folder change still shows its value to a member", async () => {
    const f = await fixture();
    await changed(f, { change: { actorUserId: f.owner, action: "visibility.folder", to: "private", visibility: "private" } });
    const row = (await eventsFor(f, f.outsider)).find((event) => event.action === "visibility.folder");
    expect(row?.details).toEqual({ visibility: "private" });
  });
});
