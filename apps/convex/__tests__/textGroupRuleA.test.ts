import { afterEach, describe, expect, test, vi } from "vitest";
import { addMember, createUser, createWorkspace, setupTest } from "./fixtures.helpers";
import { groupRuleACovers, liveReach, ownerRoomNames } from "../functions/lib/textGroupReach";

/**
 * RULE A, CONTROL-PLANE HALF (signed 2026-12-11; `docs/decisions/texting-assistant/group-rule-a.md`).
 *
 * Behind `CONTEXT_GROUP_RULE_A`, on by default since SUPA-209 (`off` is the kill-switch): each workspace a chat reaches carries every person's own standing
 * there (role, tier, names), re-read on every call, so the gateway can open a note only when it opens for all of them.
 * Made-up workspaces and people only.
 *
 * ## Sabotage record (run by hand; each must fail a test here)
 *
 *   `groupRuleACovers` returning false when unset        -> "on by default" fails
 *   `groupRuleACovers` ignoring `off`                    -> "`off` is the kill-switch" fails
 *   `roomOf` giving an editor `private`                  -> "owners hold private, everyone else team" fails
 *   `liveReach` caching people between calls             -> "someone demoted is re-read on the next call" fails
 *   `liveReach` carrying people beside a guest's number  -> "a guest keeps today's rule" fails
 *   `liveReach` ignoring `room` (the asker alone)          -> "an ask's grant is judged by the whole chat" fails
 *   `ownerRoomNames` adding a sealed folder's token        -> "an owner gets the others' tokens outside sealed folders" fails
 *   `displayNameOf` passing an address through              -> "roomRoles name people, never addresses" fails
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

describe("CONTEXT_GROUP_RULE_A", () => {
  test("on by default; on, or a list of handles", () => {
    expect(groupRuleACovers("meadow-made-up", undefined)).toBe(true);
    expect(groupRuleACovers("meadow-made-up", "")).toBe(true);
    expect(groupRuleACovers("meadow-made-up", "on")).toBe(true);
    expect(groupRuleACovers("meadow-made-up", "@other, @Meadow-Made-Up")).toBe(true);
    expect(groupRuleACovers("meadow-made-up", "other")).toBe(false);
  });

  test("`off` is the kill-switch everywhere, staging and production alike", () => {
    vi.stubEnv("APP_ENV", "staging");
    expect(groupRuleACovers("meadow-made-up", "off")).toBe(false);
    expect(groupRuleACovers("meadow-made-up", " OFF ")).toBe(false);
    vi.stubEnv("APP_ENV", "production");
    expect(groupRuleACovers("meadow-made-up", "off")).toBe(false);
    expect(groupRuleACovers("meadow-made-up", undefined)).toBe(true);
  });

  test("flag off: rows carry no people, as today", async () => {
    const w = await world();
    vi.stubEnv("CONTEXT_GROUP_RULE_A", "off");
    await w.t.run(async (ctx) => {
      const rows = await liveReach(ctx, [w.meadow], [w.ana, w.ben], w.ana);
      expect(rows.map((row) => ({ role: row.role, people: row.people }))).toEqual([{ role: "owner", people: undefined }]);
    });
  });

  test("owners hold private, everyone else team; the chat's role is still the lowest", async () => {
    const w = await world();
    vi.stubEnv("CONTEXT_GROUP_RULE_A", "on");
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

  test("someone demoted is re-read on the next call", async () => {
    const w = await world();
    vi.stubEnv("CONTEXT_GROUP_RULE_A", "on");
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
    vi.stubEnv("CONTEXT_GROUP_RULE_A", "on");
    await w.t.run(async (ctx) => {
      const rows = await liveReach(ctx, [w.meadow], [w.ana, w.ben], w.ana, ["+15555550199"]);
      for (const row of rows) expect(row.people).toBeUndefined();
    });
  });

  test("an ask's grant is judged by the whole chat, not the asker alone", async () => {
    const w = await world();
    vi.stubEnv("CONTEXT_GROUP_RULE_A", "on");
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
    vi.stubEnv("CONTEXT_GROUP_RULE_A", "on");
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
