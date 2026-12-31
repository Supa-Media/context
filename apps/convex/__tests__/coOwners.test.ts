/**
 * One owner, plus co-owners (decided by the owner, 2026-11-25;
 * `docs/decisions/identity-and-access/co-owners.md`, `functions/lib/workspaces/coOwners.ts`).
 *
 * Covers: only a shared workspace's owner makes a co-owner, after their email code; a co-owner runs the workspace
 * like the owner (removes and re-roles members) but takes none of the one-way steps (delete, hand over, make or remove
 * co-owners, disconnect storage, the billing portal); nobody changes or removes the owner; a co-owner steps down and
 * leaves on their own; the owner hands over to a co-owner and stays on as one; the owner's account going leaves the
 * workspace to the longest-serving co-owner; on a workspace whose object decides its members, an owner-role change is
 * queued object-first and lands in Convex only behind it.
 *
 * Sabotage, each confirmed to fail a case here: `requirePrimaryOwner` checking only the owner role; dropping the
 * email-code check from making a co-owner; writing the role straight to Convex on an `object` workspace; leaving
 * `handToSuccessor` out of account deletion; resolving the owner from a page of member rows rather than their own row.
 *
 * Every value is fake (example.invalid).
 */

import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { runTakeAway, type OpenObject } from "../functions/accessTakeAway";
import {
  asPhoneOnly,
  asUser,
  captureError,
  createUser,
  createWorkspace,
  errorCode,
  joinViaInvitation,
  setupTest,
  type TestConvex,
} from "./fixtures.helpers";

async function team() {
  const t = setupTest();
  const owner = await createUser(t, "co-owner-owner@example.invalid");
  const tess = await createUser(t, "co-owner-tess@example.invalid");
  const john = await createUser(t, "co-owner-john@example.invalid");
  const lk = await createUser(t, "co-owner-lk@example.invalid");
  const workspaceId = await createWorkspace(t, owner, "co-owner-team", { kind: "shared", displayName: "Co-owner Team" });
  for (const [invitee, addressedTo, role] of [
    [tess, "co-owner-tess@example.invalid", "editor"],
    [john, "co-owner-john@example.invalid", "editor"],
    [lk, "co-owner-lk@example.invalid", "member"],
  ] as const) {
    await joinViaInvitation(t, { workspaceId, owner, invitee, addressedTo, role });
  }
  return { t, owner, tess, john, lk, workspaceId };
}

const makeCoOwner = (t: TestConvex, actor: Id<"users">, workspaceId: Id<"workspaces">, userId: Id<"users">) =>
  asUser(t, actor).mutation(api.functions.workspaces.setMemberRole, { workspaceId, userId, role: "owner" });

const roles = async (t: TestConvex, viewer: Id<"users">, workspaceId: Id<"workspaces">) =>
  Object.fromEntries(
    (await asUser(t, viewer).query(api.functions.workspaces.listMembers, { workspaceId })).map((m) => [
      m.userId,
      m.isOwner ? "OWNER" : m.role,
    ]),
  );

const codeOf = async (run: () => Promise<unknown>) => errorCode(await captureError(run));

describe("making a co-owner", () => {
  test("the owner makes one; the list tells the owner from co-owners; the audit names it", async () => {
    const { t, owner, tess, workspaceId } = await team();
    expect(await makeCoOwner(t, owner, workspaceId, tess)).toEqual({ role: "owner" });
    const members = await asUser(t, tess).query(api.functions.workspaces.listMembers, { workspaceId });
    expect(members.filter((m) => m.role === "owner").map((m) => [m.userId, m.isOwner])).toEqual([
      [owner, true],
      [tess, false],
    ]);
    const events = await asUser(t, owner).query(api.functions.audit.listEvents, { workspaceId });
    expect(events.find((e) => e.action === "member.role_changed")?.details).toMatchObject({ targetUserId: tess, role: "owner" });
  });

  test("a co-owner, an editor or a member cannot make one", async () => {
    const { t, owner, tess, john, lk, workspaceId } = await team();
    await makeCoOwner(t, owner, workspaceId, tess);
    expect(await codeOf(() => makeCoOwner(t, tess, workspaceId, john))).toBe("OWNER_ONLY");
    expect(await codeOf(() => makeCoOwner(t, john, workspaceId, john))).toBe("INSUFFICIENT_ROLE");
    expect(await codeOf(() => makeCoOwner(t, lk, workspaceId, lk))).toBe("INSUFFICIENT_ROLE");
    expect(await roles(t, owner, workspaceId)).toMatchObject({ [john]: "editor", [lk]: "member" });
  });

  test("a phone alone cannot make one: it needs the owner's email code", async () => {
    const { t, owner, tess, workspaceId } = await team();
    const { view } = await asPhoneOnly(t, owner);
    expect(
      await codeOf(() => view.mutation(api.functions.workspaces.setMemberRole, { workspaceId, userId: tess, role: "owner" })),
    ).toBe("EMAIL_PROOF_REQUIRED");
    expect(await roles(t, owner, workspaceId)).toMatchObject({ [tess]: "editor" });
  });

  test("a personal workspace keeps one owner", async () => {
    const t = setupTest();
    const alice = await createUser(t, "co-owner-alice@example.invalid");
    const bob = await createUser(t, "co-owner-bob@example.invalid");
    const personal = await createWorkspace(t, alice, "co-owner-alice");
    await joinViaInvitation(t, { workspaceId: personal, owner: alice, invitee: bob, addressedTo: "co-owner-bob@example.invalid", role: "editor" });
    expect(await codeOf(() => makeCoOwner(t, alice, personal, bob))).toBe("PERSONAL_CONTEXT");
  });
});

describe("what a co-owner can and cannot do", () => {
  test("runs the people like the owner: changes roles and removes editors and members", async () => {
    const { t, owner, tess, john, lk, workspaceId } = await team();
    await makeCoOwner(t, owner, workspaceId, tess);
    await asUser(t, tess).mutation(api.functions.workspaces.setMemberRole, { workspaceId, userId: john, role: "member" });
    expect(await asUser(t, tess).mutation(api.functions.workspaces.removeMember, { workspaceId, userId: lk })).toEqual({ removed: true });
    expect(await roles(t, owner, workspaceId)).toEqual({ [owner]: "OWNER", [tess]: "owner", [john]: "member" });
  });

  test("never touches the owner, nor another co-owner", async () => {
    const { t, owner, tess, john, workspaceId } = await team();
    await makeCoOwner(t, owner, workspaceId, tess);
    await makeCoOwner(t, owner, workspaceId, john);
    const set = (actor: Id<"users">, userId: Id<"users">) =>
      asUser(t, actor).mutation(api.functions.workspaces.setMemberRole, { workspaceId, userId, role: "editor" });
    expect(await codeOf(() => set(tess, owner))).toBe("CANNOT_CHANGE_OWNER_ROLE");
    expect(await codeOf(() => set(tess, john))).toBe("OWNER_ONLY");
    expect(await codeOf(() => asUser(t, tess).mutation(api.functions.workspaces.removeMember, { workspaceId, userId: owner }))).toBe(
      "CANNOT_REMOVE_OWNER",
    );
    expect(await codeOf(() => asUser(t, tess).mutation(api.functions.workspaces.removeMember, { workspaceId, userId: john }))).toBe("CO_OWNER");
    expect(await roles(t, owner, workspaceId)).toMatchObject({ [owner]: "OWNER", [tess]: "owner", [john]: "owner" });
  });

  test("takes none of the one-way steps", async () => {
    const { t, owner, tess, workspaceId } = await team();
    await makeCoOwner(t, owner, workspaceId, tess);
    const as = asUser(t, tess);
    expect(await codeOf(() => as.mutation(api.functions.account.deleteWorkspace, { workspaceId, confirmSlug: "co-owner-team" }))).toBe("OWNER_ONLY");
    expect(await codeOf(() => as.mutation(api.functions.workspaces.handOver, { workspaceId, userId: tess }))).toBe("OWNER_ONLY");
    expect(await codeOf(() => as.mutation(api.functions.storage.disconnectStorage, { workspaceId }))).toBe("OWNER_ONLY");
    expect(await codeOf(() => as.mutation(api.functions.billing.startPortal, { workspaceId }))).toBe("OWNER_ONLY");
  });
});

describe("stepping down and leaving", () => {
  test("a co-owner steps down and leaves on their own; the owner removes a co-owner by stepping them down first", async () => {
    const { t, owner, tess, john, workspaceId } = await team();
    await makeCoOwner(t, owner, workspaceId, tess);
    await makeCoOwner(t, owner, workspaceId, john);
    expect(await asUser(t, tess).mutation(api.functions.workspaces.setMemberRole, { workspaceId, userId: tess, role: "editor" })).toEqual({
      role: "editor",
    });
    expect(await asUser(t, john).mutation(api.functions.workspaces.leaveWorkspace, { workspaceId })).toEqual({ left: true });
    await makeCoOwner(t, owner, workspaceId, tess);
    await asUser(t, owner).mutation(api.functions.workspaces.setMemberRole, { workspaceId, userId: tess, role: "member" });
    expect(await asUser(t, owner).mutation(api.functions.workspaces.removeMember, { workspaceId, userId: tess })).toEqual({ removed: true });
  });

  test("the owner cannot leave or step down while they own it", async () => {
    const { t, owner, tess, workspaceId } = await team();
    await makeCoOwner(t, owner, workspaceId, tess);
    expect(await codeOf(() => asUser(t, owner).mutation(api.functions.workspaces.leaveWorkspace, { workspaceId }))).toBe("OWNER_CANNOT_LEAVE");
    expect(
      await codeOf(() => asUser(t, owner).mutation(api.functions.workspaces.setMemberRole, { workspaceId, userId: owner, role: "editor" })),
    ).toBe("CANNOT_CHANGE_OWNER_ROLE");
  });
});

describe("handing the workspace over", () => {
  test("only to a co-owner; the old owner stays a co-owner and loses the one-way steps", async () => {
    const { t, owner, tess, john, workspaceId } = await team();
    expect(await codeOf(() => asUser(t, owner).mutation(api.functions.workspaces.handOver, { workspaceId, userId: john }))).toBe("NOT_A_CO_OWNER");
    await makeCoOwner(t, owner, workspaceId, tess);
    expect(await asUser(t, owner).mutation(api.functions.workspaces.handOver, { workspaceId, userId: tess })).toEqual({ ownerUserId: tess });
    expect(await roles(t, owner, workspaceId)).toMatchObject({ [owner]: "owner", [tess]: "OWNER" });
    expect(await codeOf(() => makeCoOwner(t, owner, workspaceId, john))).toBe("OWNER_ONLY");
    expect(await makeCoOwner(t, tess, workspaceId, john)).toEqual({ role: "owner" });
    // Handed over, the old owner may now leave.
    expect(await asUser(t, owner).mutation(api.functions.workspaces.leaveWorkspace, { workspaceId })).toEqual({ left: true });
    const events = await asUser(t, tess).query(api.functions.audit.listEvents, { workspaceId });
    expect(events.find((e) => e.action === "workspace.owner_changed")?.details).toMatchObject({ previousOwnerUserId: owner, ownerUserId: tess });
  });

  test("a phone alone cannot hand it over", async () => {
    const { t, owner, tess, workspaceId } = await team();
    await makeCoOwner(t, owner, workspaceId, tess);
    const { view } = await asPhoneOnly(t, owner);
    expect(await codeOf(() => view.mutation(api.functions.workspaces.handOver, { workspaceId, userId: tess }))).toBe("EMAIL_PROOF_REQUIRED");
  });

  test("the owner's account going leaves the workspace to the longest-serving co-owner", async () => {
    const { t, owner, tess, john, workspaceId } = await team();
    await makeCoOwner(t, owner, workspaceId, tess);
    await makeCoOwner(t, owner, workspaceId, john);
    await asUser(t, owner).mutation(api.functions.account.deleteAccount, {});
    expect(await roles(t, tess, workspaceId)).toMatchObject({ [tess]: "OWNER", [john]: "owner" });
    const workspace = await t.run((ctx) => ctx.db.get(workspaceId));
    expect(workspace?.ownerUserId).toBe(tess);
  });
});

describe("where the object decides the members", () => {
  function fakeObject() {
    const puts: { userId: string; role: string }[] = [];
    const open: OpenObject = () => ({
      members: {
        remove: async (userIds) => ({ removed: userIds.length }),
        put: async (rows: unknown[]) => {
          for (const row of rows as { userId: string; role: string }[]) puts.push({ userId: row.userId, role: row.role });
          return { kept: rows.length };
        },
      },
      invites: { remove: async (ids) => ({ removed: ids.length }) },
      access: { connections: { put: async () => ({ kept: 0 }), revoke: async () => ({ revoked: true }) }, phones: { signedOut: async () => ({ removed: true }) } },
    });
    return { puts, open };
  }

  test("making a co-owner is queued, put in the object, and only then written to Convex", async () => {
    const { t, owner, tess, workspaceId } = await team();
    // The object keys a member by their personal workspace, as every member row it holds.
    await createWorkspace(t, tess, "co-owner-tess");
    await t.run((ctx) => ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "bucket", since: 0, access: "object" }));
    expect(await makeCoOwner(t, owner, workspaceId, tess)).toEqual({ role: "owner", pending: true });
    const [job] = await t.run((ctx) => ctx.db.query("accessTakeAways").collect());
    expect(job).toMatchObject({ kind: "role", userId: tess, role: "owner", actorId: owner });
    const before = await t.run((ctx) =>
      ctx.db.query("workspaceMembers").withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId)).collect(),
    );
    expect(before.find((m) => m.userId === tess)?.role).toBe("editor");

    const fake = fakeObject();
    expect(await t.action((ctx) => runTakeAway(ctx, job._id, fake.open))).toBe("done");
    expect(fake.puts).toEqual([{ userId: String(tess), role: "owner" }]);
    expect(await roles(t, owner, workspaceId)).toMatchObject({ [tess]: "owner" });
    expect(await t.run((ctx) => ctx.db.query("accessTakeAways").collect())).toEqual([]);
  });
});

describe("a workspace with more members than one page of them", () => {
  /** 200 members, one page of `workspaceMembers` by creation order, who joined before the co-owner did. */
  async function fillWithMembers(t: TestConvex, workspaceId: Id<"workspaces">) {
    await t.run(async (ctx) => {
      for (let i = 0; i < 200; i += 1) {
        const userId = await ctx.db.insert("users", { email: `co-owner-filler-${i}@example.invalid`, emailVerificationTime: 1, createdAt: 1 });
        await ctx.db.insert("workspaceMembers", { workspaceId, userId, role: "member", joinedAt: 2 });
      }
    });
  }

  // Who the owner is decides every one-way step, so it is never read off a page of rows: with the owner's own row
  // outside that page, a page read falls through to the creator, who handed the workspace away and is a co-owner now.
  test("the owner is the owner however many members joined before them", async () => {
    const { t, owner, john, workspaceId } = await team();
    await fillWithMembers(t, workspaceId);
    const late = await createUser(t, "co-owner-late@example.invalid");
    await joinViaInvitation(t, { workspaceId, owner, invitee: late, addressedTo: "co-owner-late@example.invalid", role: "editor" });
    await makeCoOwner(t, owner, workspaceId, late);
    expect(await asUser(t, owner).mutation(api.functions.workspaces.handOver, { workspaceId, userId: late })).toEqual({ ownerUserId: late });
    expect(await codeOf(() => makeCoOwner(t, owner, workspaceId, john))).toBe("OWNER_ONLY");
    expect(await makeCoOwner(t, late, workspaceId, john)).toEqual({ role: "owner" });
  });

  // The fallback for a row from before co-owners existed, where neither the named owner nor the creator holds the
  // role: the earliest-joined owner, found however far down the workspace's members their row sits.
  test("the earliest-joined owner is found with a page of members in front of them", async () => {
    const { t, owner, tess, john, workspaceId } = await team();
    await fillWithMembers(t, workspaceId);
    const late = await createUser(t, "co-owner-fallback@example.invalid");
    await joinViaInvitation(t, { workspaceId, owner, invitee: late, addressedTo: "co-owner-fallback@example.invalid", role: "editor" });
    await makeCoOwner(t, owner, workspaceId, late);
    await t.run(async (ctx) => {
      const creator = (await ctx.db.query("workspaceMembers").withIndex("by_workspace_user", (q) => q.eq("workspaceId", workspaceId).eq("userId", owner)).unique())!;
      await ctx.db.patch(creator._id, { role: "editor" });
    });
    expect(await makeCoOwner(t, late, workspaceId, john)).toEqual({ role: "owner" });
    expect(await codeOf(() => makeCoOwner(t, tess, workspaceId, tess))).toBe("INSUFFICIENT_ROLE");
  });
});
