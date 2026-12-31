import { afterEach, describe, expect, test, vi } from "vitest";
import { addMember, createUser, createWorkspace, setupTest } from "./fixtures.helpers";
import { GROUP_RULE_A_FLAG, groupRuleAOn, liveReach, ownerRoomNames } from "../functions/lib/textGroupReach";
import * as workspaceAuth from "../functions/lib/workspaceAuth";
import { turnOnFlagFor } from "./featureFlags.helpers";
import { putOnObject, stopTreeCopy } from "./treeCopyStop.helpers";
import type { TestConvex } from "./fixtures.helpers";
import type { Id } from "../_generated/dataModel";

/**
 * RULE A, CONTROL-PLANE HALF (signed 2026-12-11; `docs/decisions/texting-assistant/group-rule-a.md`).
 *
 * Behind the feature flag `tex.group-rule-a`, on by default (SUPA-209; the console's `off` row is the kill-switch): each workspace a chat reaches carries every person's own standing
 * there (role, tier, names), re-read on every call, so the gateway can open a note only when it opens for all of them.
 * Made-up workspaces and people only.
 *
 * ## Sabotage record (run by hand; each must fail a test here)
 *
 *   `groupRuleAOn` returning false with no flag row     -> "on by default" fails
 *   `groupRuleAOn` ignoring the `off` row               -> "`off` is the kill-switch" fails
 *   `groupRuleAOn` asking only the first person         -> "`people` mode covers a chat only when everyone is listed" fails
 *   `roomOf` giving an editor `private`                  -> "owners hold private, everyone else team" fails
 *   `liveReach` caching people between calls             -> "someone demoted is re-read on the next call" fails
 *   `liveReach` carrying people beside a guest's number  -> "a guest keeps today's rule" fails
 *   `liveReach` ignoring `room` (the asker alone)          -> "an ask's grant is judged by the whole chat" fails
 *   `ownerRoomNames` adding a sealed folder's token        -> "an owner gets the others' tokens outside sealed folders" fails
 *   `displayNameOf` passing an address through              -> "roomRoles name people, never addresses" fails
 *   `personalRoomOf` ignoring `copyStale`                    -> "a stale copy names no guest in the asker's personal room" fails
 */

afterEach(() => {
  vi.unstubAllEnvs();
});

async function world() {
  const t = setupTest();
  const ana = await createUser(t, "ana@example.invalid");
  const ben = await createUser(t, "ben@example.invalid");
  const cal = await createUser(t, "cal@example.invalid");
  const meadow = await createWorkspace(t, ana, "meadow-made-up", { kind: "shared" });
  await addMember(t, meadow, ben, "owner");
  await addMember(t, meadow, cal, "member");
  return { t, ana, ben, cal, meadow };
}

/** The console's Features tab setting the flag to `off` for everyone. */
async function turnRuleAOff(t: TestConvex, by: Id<"users">): Promise<void> {
  await t.run(async (ctx) => {
    await ctx.db.insert("featureFlags", { flagId: GROUP_RULE_A_FLAG, mode: "off", updatedAt: 1, updatedBy: by });
  });
}

describe("tex.group-rule-a", () => {
  test("on by default: no console row covers every chat", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      expect(await groupRuleAOn(ctx, [w.ana, w.ben, w.cal])).toBe(true);
    });
  });

  test("`off` is the kill-switch everywhere, staging and production alike", async () => {
    const w = await world();
    await turnRuleAOff(w.t, w.ana);
    vi.stubEnv("APP_ENV", "staging");
    await w.t.run(async (ctx) => {
      expect(await groupRuleAOn(ctx, [w.ana])).toBe(false);
    });
    vi.stubEnv("APP_ENV", "production");
    await w.t.run(async (ctx) => {
      expect(await groupRuleAOn(ctx, [w.ana])).toBe(false);
    });
  });

  test("the old Convex env no longer switches it", async () => {
    const w = await world();
    vi.stubEnv("CONTEXT_GROUP_RULE_A", "off");
    await w.t.run(async (ctx) => {
      expect(await groupRuleAOn(ctx, [w.ana, w.ben])).toBe(true);
      expect((await liveReach(ctx, [w.meadow], [w.ana, w.ben], w.ana))[0].people).toBeDefined();
    });
  });

  test("`people` mode covers a chat only when everyone is listed", async () => {
    const w = await world();
    await turnOnFlagFor(w.t, GROUP_RULE_A_FLAG, w.ana);
    await w.t.run(async (ctx) => {
      expect(await groupRuleAOn(ctx, [w.ana])).toBe(true);
      expect(await groupRuleAOn(ctx, [w.ana, w.ben])).toBe(false);
      expect(await groupRuleAOn(ctx, [w.ben, w.ana])).toBe(false);
      expect((await liveReach(ctx, [w.meadow], [w.ana, w.ben], w.ana))[0].people).toBeUndefined();
    });
  });

  test("flag off: rows carry no people, as today", async () => {
    const w = await world();
    await turnRuleAOff(w.t, w.ana);
    await w.t.run(async (ctx) => {
      const rows = await liveReach(ctx, [w.meadow], [w.ana, w.ben], w.ana);
      expect(rows.map((row) => ({ role: row.role, people: row.people }))).toEqual([{ role: "owner", people: undefined }]);
    });
  });

  test("owners hold private, everyone else team; the chat's role is still the lowest", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      const owners = await liveReach(ctx, [w.meadow], [w.ana, w.ben], w.ana);
      expect(owners[0].role).toBe("owner");
      expect(owners[0].people?.map((p) => ({ role: p.role, tier: p.tier }))).toEqual([
        { role: "owner", tier: "private" },
        { role: "owner", tier: "private" },
      ]);
      const mixed = await liveReach(ctx, [w.meadow], [w.ana, w.cal], w.ana);
      expect(mixed[0].role).toBe("member");
      expect(mixed[0].people?.map((p) => p.tier).sort()).toEqual(["private", "team"]);
    });
  });

  test("a shared room reads each membership and the common access rows once, and skips rows without names", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      // Handle resolution and display names also query workspaceMembers, by different indexes.
      const membership = vi.spyOn(workspaceAuth, "getMembership");
      const query = vi.spyOn(ctx.db, "query");
      try {
        const room = { people: [w.ana, w.cal, w.ben], guests: [] };
        const read = (names: boolean) => liveReach(ctx, [w.meadow], [w.ana, w.cal], w.ana, [], Date.now(), true, room, names);
        const reads = (table: string) => query.mock.calls.filter(([name]) => name === table).length;
        const named = await read(true);
        expect(named[0].people).toHaveLength(3);
        expect(membership).toHaveBeenCalledTimes(3);
        expect(reads("nodeAccessState")).toBe(1);
        query.mockClear();
        membership.mockClear();
        const plain = await read(false);
        expect(plain[0].people?.map(person => person.grantedNames)).toEqual([[], [], []]);
        expect(membership).toHaveBeenCalledTimes(3);
        expect(reads("nodeAccessState")).toBe(0);
      } finally {
        query.mockRestore();
        membership.mockRestore();
      }
    });
  });

  test("row grants stay personal and local to a workspace, and a later read sees revocation", async () => {
    const w = await world();
    const other = await createWorkspace(w.t, w.ana, "elsewhere-made-up", { kind: "shared" });
    await addMember(w.t, other, w.ben, "member");
    await addMember(w.t, other, w.cal, "member");
    const id = await w.t.run(async ctx => {
      const ben = await ctx.db.query("workspaceMembers")
        .withIndex("by_workspace_user", q => q.eq("workspaceId", w.meadow).eq("userId", w.ben)).unique();
      await ctx.db.patch(ben!._id, { role: "member" });
      const snapshot = [{ path: "trip.md", noteId: "trip-made-up-01", kind: "file" as const,
        grantees: [{ kind: "user" as const, id: w.cal, role: "edit" as const }] }];
      const state = await ctx.db.query("nodeAccessState").withIndex("by_workspace", q => q.eq("workspaceId", w.meadow)).unique();
      if (!state) return await ctx.db.insert("nodeAccessState", { workspaceId: w.meadow, version: 1, orphans: [], snapshot });
      await ctx.db.patch(state._id, { snapshot });
      return state._id;
    });
    const read = () => w.t.run(async ctx => await liveReach(ctx, [w.meadow, other], [w.ana, w.ben, w.cal], w.ana));
    const rows = await read();
    const tokens = (ws: Id<"workspaces">) => rows.find(row => row.workspace._id === ws)?.people
      ?.map(person => person.grantedNames.filter(name => name.startsWith("#trip")));
    const grant = ["#trip-made-up-01", "#trip-made-up-01!edit"];
    expect(tokens(w.meadow)).toEqual([grant, [], grant]);
    expect(tokens(other)).toEqual([[], [], []]);
    await w.t.run(async ctx => await ctx.db.patch(id, { snapshot: [] }));
    expect(JSON.stringify(await read())).not.toContain("#trip");
  });

  test("a stale copy names no guest in the asker's personal room", async () => {
    const w = await world();
    // Ana's own personal workspace, with a note granted to Ben by name.
    const personal = await createWorkspace(w.t, w.ana, "ana-made-up", { kind: "personal" });
    await w.t.run(async (ctx) => {
      await ctx.db.insert("nodeAccessState", {
        workspaceId: personal,
        version: 1,
        orphans: [],
        snapshot: [{
          path: "plan.md",
          noteId: "ana-note-made-up-01",
          kind: "file" as const,
          grantees: [{ kind: "user" as const, id: w.ben, role: "view" as const }],
        }],
      });
    });
    const room = { people: [w.ana, w.ben], guests: [] };
    const guestNames = async () => {
      const rows = await w.t.run(async (ctx) => await liveReach(ctx, [personal], [w.ana], w.ana, [], Date.now(), true, room));
      expect(rows[0]).toMatchObject({ askerOwn: true });
      return rows[0].people?.find((person) => person.userId === w.ben)?.grantedNames ?? [];
    };

    expect(await guestNames()).toContain("#ana-note-made-up-01");

    await putOnObject(w.t, personal);
    await stopTreeCopy(w.t);
    expect(await guestNames()).toEqual([]);
  });

  test("someone demoted is re-read on the next call", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      expect((await liveReach(ctx, [w.meadow], [w.ana, w.ben], w.ana))[0].people?.every((p) => p.tier === "private")).toBe(true);
      const row = await ctx.db
        .query("workspaceMembers")
        .withIndex("by_workspace_user", (q) => q.eq("workspaceId", w.meadow).eq("userId", w.ben))
        .unique();
      await ctx.db.patch(row!._id, { role: "editor" });
      const after = await liveReach(ctx, [w.meadow], [w.ana, w.ben], w.ana);
      expect(after[0].people?.find((p) => p.userId === w.ben)).toMatchObject({ role: "editor", tier: "team" });
    });
  });

  test("a guest keeps today's rule", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      const rows = await liveReach(ctx, [w.meadow], [w.ana, w.ben], w.ana, ["+15555550199"]);
      for (const row of rows) expect(row.people).toBeUndefined();
    });
  });

  test("an ask's grant is judged by the whole chat, not the asker alone", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      // The asker's own grant reads for the asker alone; the room is everyone in the chat.
      const alone = await liveReach(ctx, [w.meadow], [w.ana], w.ana);
      expect(alone[0].people?.map((p) => p.userId)).toEqual([w.ana]);
      const judged = await liveReach(ctx, [w.meadow], [w.ana], w.ana, [], Date.now(), true, { people: [w.ana, w.cal], guests: [] });
      expect(judged[0].role).toBe("owner");
      expect(judged[0].people?.map((p) => p.tier).sort()).toEqual(["private", "team"]);
      expect(judged[0].askerRole).toBe("owner");
      // A guest anywhere in the chat keeps today's rule, even on the asker's own grant.
      const guest = await liveReach(ctx, [w.meadow], [w.ana], w.ana, [], Date.now(), true, { people: [w.ana, w.cal], guests: ["+15555550199"] });
      expect(guest[0].people).toBeUndefined();
    });
  });

  test("roomRoles name people, never addresses", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      await ctx.db.patch(w.ben, { name: "Ben Made-Up" });
      await ctx.db.patch(w.cal, { name: "cal@example.invalid" });
      const rows = await liveReach(ctx, [w.meadow], [w.ben, w.cal], w.ben);
      const roles = rows[0].roomRoles ?? [];
      expect(roles.find((r) => r.role === "owner")?.person).toBe("Ben Made-Up");
      for (const r of roles) expect(r.person).not.toContain("@");
      expect(rows[0].askerRole).toBe("owner");
    });
  });

  test("an owner gets the others' tokens outside sealed folders, never inside", () => {
    const rows = [
      { path: "trips/plan.md", noteId: "trip-made-up-01", kind: "file" as const, grantees: [] },
      { path: "homes", noteId: "homes-made-up-00", kind: "folder" as const, grantees: [], sealed: true as const },
      { path: "homes/one", noteId: "home-made-up-02", kind: "folder" as const, grantees: [] },
    ];
    const names = ownerRoomNames(["crew"], rows, [["#trip-made-up-01", "#home-made-up-02", "crew-made-up"]]);
    expect(names.sort()).toEqual(["#trip-made-up-01", "crew"]);
  });
});
