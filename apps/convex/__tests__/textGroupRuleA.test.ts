import { afterEach, describe, expect, test, vi } from "vitest";
import { addMember, createUser, createWorkspace, setupTest } from "./fixtures.helpers";
import { groupRuleACovers, liveReach } from "../functions/lib/textGroupReach";

/**
 * RULE A, CONTROL-PLANE HALF (Sayo's rule, Seyi's sign-off 2026-12-11; `docs/decisions/texting-assistant/group-rule-a.md`).
 *
 * Behind `CONTEXT_GROUP_RULE_A`, off by default: each workspace a chat reaches carries every person's own standing
 * there (role, tier, names), re-read on every call, so the gateway can open a note only when it opens for all of them.
 * Made-up workspaces and people only.
 *
 * ## Sabotage record (run by hand; each must fail a test here)
 *
 *   `groupRuleACovers` returning true when unset         -> "off by default" fails
 *   `roomOf` giving an editor `private`                  -> "owners hold private, everyone else team" fails
 *   `liveReach` caching people between calls             -> "someone demoted is re-read on the next call" fails
 *   `liveReach` carrying people beside a guest's number  -> "a guest keeps today's rule" fails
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
  test("off by default; on, or a list of handles", () => {
    expect(groupRuleACovers("meadow-made-up", undefined)).toBe(false);
    expect(groupRuleACovers("meadow-made-up", "")).toBe(false);
    expect(groupRuleACovers("meadow-made-up", "on")).toBe(true);
    expect(groupRuleACovers("meadow-made-up", "@other, @Meadow-Made-Up")).toBe(true);
    expect(groupRuleACovers("meadow-made-up", "other")).toBe(false);
  });

  test("unset: on for staging alone, never production; `off` turns staging off", () => {
    expect(groupRuleACovers("meadow-made-up", undefined, { APP_ENV: "staging" })).toBe(true);
    expect(groupRuleACovers("meadow-made-up", undefined, { APP_ENV: "production" })).toBe(false);
    expect(groupRuleACovers("meadow-made-up", undefined, {})).toBe(false);
    expect(groupRuleACovers("meadow-made-up", "off", { APP_ENV: "staging" })).toBe(false);
  });

  test("flag off: rows carry no people, as today", async () => {
    const w = await world();
    vi.stubEnv("CONTEXT_GROUP_RULE_A", "");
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
});
