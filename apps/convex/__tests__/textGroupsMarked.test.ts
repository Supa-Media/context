/**
 * A legacy guest chat's turn may take its people off a folder (`clearGuests`, `lib/textGroupGuestSync.ts`), and a
 * chat with a home may take somebody who left off the home's row in the pinned workspace (`makeChatHome`), so the
 * gateway route runs the turn inside `objectFirst` for each workspace it may touch (`functions/textGroupsMarked.ts`).
 * Production's report of unmarked narrowings named both (2026-11-02). Every other chat's turn runs as it did, with no
 * mark and no wait.
 *
 * Sabotage, each confirmed to fail a case here: have `turnWorkspaces` leave out the guest chat's workspace, the
 * one it left people in, or the pinned one for a home, have the route call the turn straight, or have the mutation's
 * own refusal (`internalMutationUnlessNarrows`) pass a turn that takes somebody off a home.
 *
 * A turn that takes nobody off anything is tried first without a mark, and opens none (2026-12-31: every group text
 * waited on two calls to the object and on whatever else was on its way there).
 */

import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { agentTextsGroupHandler } from "../functions/lib/gatewayRoutes/agentTextGroups";
import { groupKeyOf } from "../functions/textGroups";
import { createUser, createWorkspace, setupTest } from "./fixtures.helpers";
import { pinnedWorld } from "./pinnedReaders.helpers";

const LINE = "+15555550001";
const GROUP = "8F2C3D1A-A5B7-4E9F-8C1D-2A3B4C5D6E7F";
const ADA = "+15555550100";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("a group chat's turn and the workspace's object", () => {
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

  /** The route, with the control plane stubbed: which mutations it ran, in order. */
  async function routeRuns(marked: string[], { narrows = true, fails, roster }: { narrows?: boolean; fails?: Error; roster?: unknown } = {}): Promise<string[]> {
    const ran: string[] = [];
    const ctx = {
      runQuery: async (ref: Parameters<typeof getFunctionName>[0], args: { groupKey?: string }) => {
        const name = getFunctionName(ref);
        if (name === "functions/textGroupsMarked:turnWorkspaces") {
          expect(args.groupKey).toBe(await groupKeyOf(LINE, GROUP));
          return marked as Id<"workspaces">[];
        }
        // Nothing waits to reach the object.
        return false;
      },
      runMutation: async (ref: Parameters<typeof getFunctionName>[0], args: { unlessNarrows?: boolean }) => {
        const name = getFunctionName(ref);
        ran.push(args.unlessNarrows === true ? `${name}, unless it narrows` : name);
        if (args.unlessNarrows === true && fails !== undefined) throw fails;
        if (args.unlessNarrows === true && narrows) throw new ConvexError({ code: "needs_mark" });
        // A workspace not judged in its object: no mark is needed, and the turn runs as before.
        if (name === "functions/workspaceObjectMarks:open") return false;
        return { status: "refused" };
      },
    };
    const response = await agentTextsGroupHandler(ctx as never, { line: LINE, groupId: GROUP, ...(roster === undefined ? { sender: ADA, participants: [ADA, LINE] } : { roster }) });
    expect(await response.json()).toEqual({ status: "refused" });
    return ran;
  }

  const TRIED = "functions/textGroups:applyGroupTurn, unless it narrows";

  test("a turn that narrows nothing runs once, with no mark and no wait", async () => {
    expect(await routeRuns(["ws-guest", "ws-pinned"], { narrows: false })).toEqual([TRIED]);
  });

  test("the list Tex sends by itself is tried the same way, and marked when it takes somebody off", async () => {
    for (const roster of [{ listed: [ADA], readAt: 5 }, { gone: [{ address: ADA, at: 5 }] }]) {
      expect(await routeRuns(["ws-pinned"], { roster })).toEqual([TRIED, "functions/workspaceObjectMarks:open", "functions/textGroups:applyGroupTurn"]);
      expect(await routeRuns(["ws-pinned"], { roster, narrows: false })).toEqual([TRIED]);
    }
  });

  test("any other failure of the first try is the turn's own: it is never run again", async () => {
    await expect(routeRuns(["ws-pinned"], { fails: new Error("down") })).rejects.toThrow("down");
    await expect(routeRuns(["ws-pinned"], { fails: new ConvexError({ code: "other" }) })).rejects.toThrow(ConvexError);
  });

  test("a legacy guest chat's turn is told to its workspace's object first", async () => {
    expect(await routeRuns(["ws-guest"])).toEqual([TRIED, "functions/workspaceObjectMarks:open", "functions/textGroups:applyGroupTurn"]);
  });

  test("a guest chat with a home is told to both objects before its turn", async () => {
    const opened = ["functions/workspaceObjectMarks:open", "functions/workspaceObjectMarks:open"];
    expect(await routeRuns(["ws-guest", "ws-pinned"])).toEqual([TRIED, ...opened, "functions/textGroups:applyGroupTurn"]);
  });

  test("any other chat's turn runs with no mark", async () => {
    expect(await routeRuns([])).toEqual(["functions/textGroups:applyGroupTurn"]);
  });
});
