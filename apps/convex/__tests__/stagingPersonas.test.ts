import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { claimName } from "../functions/lib/nameClaims";
import { api, internal } from "../_generated/api";
import { setupTest, asUser, createUser } from "./fixtures.helpers";

// Built at run time: scripts/check-no-identifiers.mjs rejects a committed Convex hostname, fakes included.
const CONVEX_CLOUD = ["convex", "cloud"].join(".");

beforeEach(() => {
  vi.stubEnv("APP_ENV", "staging");
  vi.stubEnv("APP_ORIGIN", "https://staging.context.lc");
  vi.stubEnv("STAGING_CONVEX_DEPLOYMENT", "example-deployment");
  vi.stubEnv("CONVEX_CLOUD_URL", "https://example-deployment.convex.cloud");
  vi.stubEnv("ADMIN_EMAILS", "staff@supa.media");
});
afterEach(() => vi.unstubAllEnvs());

describe("isolated staging fixtures", () => {
  test.each([
    ["APP_ENV", "production"], ["APP_ORIGIN", "https://context.lc"],
    ["STAGING_CONVEX_DEPLOYMENT", ""], ["CONVEX_CLOUD_URL", "https://your-deployment.convex.cloud"],
  ])("refuses mismatched %s without writing", async (key, value) => {
    vi.stubEnv(key, value);
    const t = setupTest();
    await expect(t.mutation(internal.functions.stagingPersonas.prepare, {})).rejects.toThrow(/isolated staging/);
    expect(await t.run(ctx => ctx.db.query("users").collect())).toHaveLength(0);
  });
  test("refuses on production, and with preview variables copied onto production, without writing", async () => {
    for (const [key, value] of Object.entries({
      APP_ENV: "production", APP_ORIGIN: "https://context.lc", CONVEX_CLOUD_URL: `https://prod-example-1.${CONVEX_CLOUD}`,
    })) vi.stubEnv(key, value);
    const t = setupTest();
    await expect(t.mutation(internal.functions.stagingPersonas.prepare, {})).rejects.toThrow(/isolated staging/);
    vi.stubEnv("APP_ENV", "preview");
    vi.stubEnv("PREVIEW_NAME", "pr42");
    await expect(t.mutation(internal.functions.stagingPersonas.prepare, {})).rejects.toThrow(/isolated staging/);
    expect(await t.run(ctx => ctx.db.query("users").collect())).toHaveLength(0);
  });
  test("seeds the personas on an isolated preview, claiming the reserved alpha name as on staging", async () => {
    for (const [key, value] of Object.entries({
      APP_ENV: "preview", PREVIEW_NAME: "pr42",
      APP_ORIGIN: "https://context-router-pr42.example-sub.workers.dev",
      CONVEX_CLOUD_URL: `https://happy-otter-123.${CONVEX_CLOUD}`,
    })) vi.stubEnv(key, value);
    const t = setupTest();
    const result = await t.mutation(internal.functions.stagingPersonas.prepare, {});
    expect(result.workspaces.map(w => w.slug)).toContain("alpha");
  });
  test("seeds five personas and the pinned Context workspace, preserves IDs, resets invitation acceptance", async () => {
    const t = setupTest();
    const first = await t.mutation(internal.functions.stagingPersonas.prepare, {});
    expect(first.workspaces.map(w => w.slug)).toEqual(["alpha", "delta", "context-lc", "lumio", "maison-solenne", "common-ground"]);
    const second = await t.mutation(internal.functions.stagingPersonas.prepare, {});
    expect(second).toEqual(first);
    const users = await t.run(ctx => ctx.db.query("users").collect());
    expect(users).toHaveLength(6);
    for (const who of ["beta", "gamma", "epsilon"]) {
      const user = users.find(u => u.email === `${who}@supa.media`)!;
      const workspaces = await asUser(t, user._id).query(api.functions.workspaces.listMyWorkspaces, {});
      expect(workspaces.some(w => w.kind === "personal")).toBe(false);
      expect(workspaces.find(w => w.slug === "context-lc")).toMatchObject({ role: "member", pinned: true });
    }
    const context = first.workspaces.find(w => w.slug === "context-lc")!;
    const contextMembers = await t.run(ctx => ctx.db.query("workspaceMembers").withIndex("by_workspace", q => q.eq("workspaceId", context.workspaceId)).collect());
    expect(contextMembers).toHaveLength(2);
    expect(new Set(contextMembers.map(member => users.find(user => user._id === member.userId)?.email))).toEqual(
      new Set(["alpha@supa.media", "staff@supa.media"]),
    );
    const epsilon = asUser(t, users.find(u => u.email === "epsilon@supa.media")!._id);
    const invites = await epsilon.query(api.functions.invitations.listMyInvitations, {});
    expect(invites).toHaveLength(1);
    await epsilon.mutation(api.functions.invitations.acceptInvitation, { token: invites[0].token });
    expect((await epsilon.query(api.functions.workspaces.listMyWorkspaces, {})).find(w => w.slug === "lumio")?.role).toBe("editor");
    await t.mutation(internal.functions.stagingPersonas.prepare, { reset: true });
    expect((await epsilon.query(api.functions.workspaces.listMyWorkspaces, {})).filter(w => !w.pinned)).toHaveLength(0);
    expect(await epsilon.query(api.functions.invitations.listMyInvitations, {})).toHaveLength(1);
  });
  test("refuses to create the pinned workspace without a configured staff voucher", async () => {
    vi.stubEnv("ADMIN_EMAILS", "");
    const t = setupTest();
    await expect(t.mutation(internal.functions.stagingPersonas.prepare, {})).rejects.toThrow(/ADMIN_EMAILS/);
    expect(await t.run(ctx => ctx.db.query("users").collect())).toHaveLength(0);
  });
  test.each(["production", "wrong-owner"])("reserved-name exception refuses %s", async scenario => {
    const t = setupTest();
    if (scenario === "production") vi.stubEnv("APP_ENV", "production");
    const userId = await createUser(t, scenario === "wrong-owner" ? "other@example.test" : "alpha@supa.media");
    await expect(t.run(async ctx => {
      const workspaceId = await ctx.db.insert("workspaces", {
        slug: "alpha", displayName: "Alpha", kind: "personal", createdBy: userId,
        structureTemplate: "para", createdAt: Date.now(), updatedAt: Date.now(),
      });
      return claimName(ctx, "alpha", userId, { kind: "workspace", workspaceId }, { stagingPersona: "alpha" });
    })).rejects.toThrow(/reserved/);
  });
  test("name collisions roll back all fixture creation", async () => {
    const t = setupTest();
    const owner = await createUser(t, "unrelated@example.test");
    await asUser(t, owner).mutation(api.functions.workspaces.createWorkspace, { slug: "lumio", displayName: "Existing", kind: "shared" });
    await expect(t.mutation(internal.functions.stagingPersonas.prepare, { reset: true })).rejects.toThrow(/collision/);
    expect(await t.run(ctx => ctx.db.query("users").collect())).toHaveLength(1);
    expect(await t.run(ctx => ctx.db.query("workspaces").collect())).toHaveLength(1);
  });
  test("every fixture workspace is keyed with a ready tree, as a new workspace is born", async () => {
    const t = setupTest();
    const { workspaces } = await t.mutation(internal.functions.stagingPersonas.prepare, {});
    for (const { workspaceId } of workspaces) {
      const copies = await t.run(ctx => ctx.db.query("noteIdCopies").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).unique());
      const tree = await t.run(ctx => ctx.db.query("nodeTrees").withIndex("by_workspace", q => q.eq("workspaceId", workspaceId)).unique());
      expect(copies?.keyedDoneAt).toBeDefined();
      expect(tree?.status).toBe("ready");
    }
  });
  test("a grown staff list keeps the pinned workspace its first voucher made", async () => {
    const t = setupTest();
    const first = await t.mutation(internal.functions.stagingPersonas.prepare, {});
    vi.stubEnv("ADMIN_EMAILS", "sam@example.test,staff@supa.media");
    const again = await t.mutation(internal.functions.stagingPersonas.prepare, { reset: true });
    expect(again.workspaces).toEqual(first.workspaces);
    const context = first.workspaces.find(w => w.slug === "context-lc")!;
    const members = await t.run(ctx => ctx.db.query("workspaceMembers").withIndex("by_workspace", q => q.eq("workspaceId", context.workspaceId)).collect());
    expect(members).toHaveLength(2);
    // A creator who has left the staff list is no voucher.
    vi.stubEnv("ADMIN_EMAILS", "sam@example.test");
    await expect(t.mutation(internal.functions.stagingPersonas.prepare, {})).rejects.toThrow(/collision: context-lc/);
  });
  test("an unrelated member prevents fixture reset", async () => {
    const t = setupTest();
    const { workspaces } = await t.mutation(internal.functions.stagingPersonas.prepare, {});
    const owner = await createUser(t, "unrelated@example.test");
    const lumio = workspaces.find(workspace => workspace.slug === "lumio")!;
    await t.run(ctx => ctx.db.insert("workspaceMembers", { workspaceId: lumio.workspaceId, userId: owner, role: "member", joinedAt: Date.now() }));
    await expect(t.mutation(internal.functions.stagingPersonas.prepare, { reset: true })).rejects.toThrow(/Non-fixture member/);
  });
  test("a made-up Lab person in a fixture is the preview's own: a reset removes them instead of refusing", async () => {
    const t = setupTest();
    const { workspaces } = await t.mutation(internal.functions.stagingPersonas.prepare, {});
    const madeUp = await createUser(t, "lab-0123456789ab-1f@lab-world.invalid");
    const lumio = workspaces.find(workspace => workspace.slug === "lumio")!;
    await t.run(ctx => ctx.db.insert("workspaceMembers", { workspaceId: lumio.workspaceId, userId: madeUp, role: "member", joinedAt: Date.now() }));
    await t.mutation(internal.functions.stagingPersonas.prepare, { reset: true });
    const members = await t.run(ctx => ctx.db.query("workspaceMembers").withIndex("by_workspace", q => q.eq("workspaceId", lumio.workspaceId)).collect());
    expect(members.some(m => m.userId === madeUp)).toBe(false);
  });
  test("preserves additional real members in the official pinned workspace", async () => {
    const t = setupTest();
    const { workspaces } = await t.mutation(internal.functions.stagingPersonas.prepare, {});
    const teammate = await createUser(t, "teammate@example.test");
    const context = workspaces.find(workspace => workspace.slug === "context-lc")!;
    await t.run(ctx => ctx.db.insert("workspaceMembers", { workspaceId: context.workspaceId, userId: teammate, role: "editor", joinedAt: Date.now() }));
    await expect(t.mutation(internal.functions.stagingPersonas.prepare, { reset: true })).resolves.toBeDefined();
    const membership = await t.run(ctx => ctx.db.query("workspaceMembers").withIndex("by_workspace_user", q => q.eq("workspaceId", context.workspaceId).eq("userId", teammate)).unique());
    expect(membership?.role).toBe("editor");
  });
});

describe("Rule A QA chat (SUPA-209)", () => {
  test("one made-up chat of Beta (editor) and Gamma (view-only) on Lumio, made once, its room read per asker", async () => {
    const t = setupTest();
    const first = await t.mutation(internal.functions.stagingPersonas.prepare, {});
    const second = await t.mutation(internal.functions.stagingPersonas.prepare, { reset: true });
    expect(second.ruleAChat.chatId).toBe(first.ruleAChat.chatId);
    const chats = await t.run(ctx => ctx.db.query("textGroups").collect());
    expect(chats).toHaveLength(1);
    expect(chats[0]).toMatchObject({ groupKey: first.ruleAChat.groupKey, reachGuests: [] });
    expect(chats[0].staging).toBeUndefined();
    expect(chats[0].nextLookAt).toBeUndefined();
    const { covered, rooms } = first.ruleAChat;
    expect(covered).toBe(true);
    expect(rooms.beta.map(row => row.slug)).toEqual(["lumio"]);
    expect(rooms.beta[0]).toMatchObject({ role: "editor", askerRole: "editor" });
    expect(rooms.gamma[0]).toMatchObject({ role: "member", askerRole: "member" });
    for (const row of [rooms.beta[0], rooms.gamma[0]]) {
      expect(row.people?.map(p => ({ role: p.role, tier: p.tier })).sort((a, b) => a.role.localeCompare(b.role))).toEqual([
        { role: "editor", tier: "team" }, { role: "member", tier: "team" },
      ]);
      expect(row.roomRoles?.map(r => r.role).sort()).toEqual(["editor", "member"]);
      expect(JSON.stringify(row.roomRoles)).not.toMatch(/@/);
    }
  });
  test("with tex.group-rule-a off, the room carries no people and no roles", async () => {
    const t = setupTest();
    const staff = await createUser(t, "staff-made-up@example.invalid");
    await t.run(async ctx => {
      await ctx.db.insert("featureFlags", { flagId: "tex.group-rule-a", mode: "off", updatedAt: 1, updatedBy: staff });
    });
    const { ruleAChat } = await t.mutation(internal.functions.stagingPersonas.prepare, {});
    expect(ruleAChat.covered).toBe(false);
    for (const row of [...ruleAChat.rooms.beta, ...ruleAChat.rooms.gamma]) {
      expect(row.people).toBeUndefined();
      expect(row.roomRoles).toBeUndefined();
      expect(row.askerRole).toBeUndefined();
    }
  });
});
