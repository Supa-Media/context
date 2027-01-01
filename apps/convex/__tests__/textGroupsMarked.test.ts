/**
 * The workspaces a group chat's turn may take somebody off something in, which Tex asks for by itself
 * (`functions/textGroupsMarked.ts`).
 *
 * Sabotage, each confirmed to fail a case here: leave out the guest chat's workspace, the one it left people in, or the
 * pinned one for a chat with a home.
 */

import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import { createUser, createWorkspace, setupTest } from "./fixtures.helpers";
import { pinnedWorld } from "./pinnedReaders.helpers";

describe("the workspaces a group chat's turn may take somebody off something in", () => {
  test("only a legacy guest chat with a workspace names one", async () => {
    const t = setupTest();
    const owner = await createUser(t, "guest-chat@example.invalid");
    const workspaceId = await createWorkspace(t, owner, "guest-chat", { kind: "shared" });
    const keys = { guest: "a".repeat(64), plain: "b".repeat(64), unbound: "c".repeat(64) };
    await t.run(async (ctx) => {
      await ctx.db.insert("textGroups", { groupKey: keys.guest, lastSeenAt: 1, workspaceId, guestFolder: "tex/chats/legacy" });
      await ctx.db.insert("textGroups", { groupKey: keys.plain, lastSeenAt: 1, workspaceId });
      await ctx.db.insert("textGroups", { groupKey: keys.unbound, lastSeenAt: 1, guestFolder: "tex/chats/none" });
    });
    const asked = (groupKey: string) => t.query(internal.functions.textGroupsMarked.turnWorkspaces, { groupKey });
    expect(await asked(keys.guest)).toEqual([workspaceId]);
    expect(await asked(keys.plain)).toEqual([]);
    expect(await asked(keys.unbound)).toEqual([]);
    expect(await asked("d".repeat(64))).toEqual([]);
  });

  test("a chat whose guest mode ended names the workspace it left people in, once", async () => {
    const t = setupTest();
    const owner = await createUser(t, "guest-left@example.invalid");
    const before = await createWorkspace(t, owner, "before", { kind: "shared" });
    const now = await createWorkspace(t, owner, "now", { kind: "shared" });
    const guestLeft = { workspaceId: before, path: "tex/chats/legacy", users: [owner] };
    const keys = { same: "1".repeat(64), other: "2".repeat(64), unbound: "3".repeat(64), again: "4".repeat(64) };
    await t.run(async (ctx) => {
      await ctx.db.insert("textGroups", { groupKey: keys.same, lastSeenAt: 1, workspaceId: before, guestLeft });
      await ctx.db.insert("textGroups", { groupKey: keys.other, lastSeenAt: 1, workspaceId: now, guestLeft });
      await ctx.db.insert("textGroups", { groupKey: keys.unbound, lastSeenAt: 1, guestLeft });
      await ctx.db.insert("textGroups", { groupKey: keys.again, lastSeenAt: 1, workspaceId: before, guestFolder: "tex/chats/legacy", guestLeft });
    });
    for (const key of Object.values(keys)) expect(await t.query(internal.functions.textGroupsMarked.turnWorkspaces, { groupKey: key })).toEqual([before]);
  });

  test("a chat with a home names the pinned workspace, and one without a home yet does not", async () => {
    const w = await pinnedWorld();
    const keys = { homed: "e".repeat(64), homeless: "f".repeat(64) };
    await w.t.run(async (ctx) => {
      await ctx.db.insert("textGroups", { groupKey: keys.homed, lastSeenAt: 1, homeWords: "amber-brook-cedar" });
      await ctx.db.insert("textGroups", { groupKey: keys.homeless, lastSeenAt: 1 });
    });
    const asked = (groupKey: string) => w.t.query(internal.functions.textGroupsMarked.turnWorkspaces, { groupKey });
    expect(await asked(keys.homed)).toEqual([w.pinned]);
    expect(await asked(keys.homeless)).toEqual([]);
  });
});
