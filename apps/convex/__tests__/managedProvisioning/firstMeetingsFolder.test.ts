import { expect, test, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import { addMember, asUser, createUser, setupTest } from "../fixtures.helpers";
import { stubCloudflare, paidContext, configured } from "./fixtures.helpers";

test.each(["fresh", "adopted", "existing", "chosen", "collision", "late", "incomplete", "duplicate"] as const)(
  "first personal binding with %s storage", async scenario => {
    const t = setupTest();
    stubCloudflare({ bucketTaken: scenario === "adopted" });
    try {
      await configured(t);
      const { workspaceId } = await paidContext(t, "first-" + scenario);
      await t.run(async ctx => {
        if (scenario === "existing") await ctx.db.patch(workspaceId, { meetingsSetupPending: undefined });
        if (scenario === "chosen") await ctx.db.patch(workspaceId, { meetingsFolder: "my-calls" });
        if (scenario === "collision") await ctx.db.insert("nodes", {
          workspaceId, name: "Meetings", path: "Meetings", noteId: "n_aaaaaaaaaaaaaaaaaaaa",
          kind: "folder", observedAt: Date.now(), access: { base: "team" },
        });
      });
      if (scenario === "duplicate") {
        const record = internal.functions.managedProvisioning.recordManagedProvisioning;
        await t.mutation(record, { workspaceId, state: "running" });
        await t.mutation(record, { workspaceId, state: "failed", errorCode: "NOT_ENTITLED" });
        expect(await t.action(internal.functions.managedProvisioning.provisionManagedStorage, { workspaceId })).toEqual({ ok: false });
        await t.run(ctx => ctx.db.patch(workspaceId, { meetingsCreatingAt: Date.now() - 700_000 }));
        expect(await t.mutation(record, { workspaceId, state: "failed", errorCode: "NOT_ENTITLED" })).toBeNull();
      }
      await t.action(internal.functions.managedProvisioning.provisionManagedStorage, { workspaceId });
      const before = await t.run(ctx => ctx.db.get(workspaceId));
      expect(before?.meetingsFolder).toBe(scenario === "chosen" ? "my-calls" : undefined);
      await t.run(async ctx => {
        await ctx.db.insert("nodes", {
          workspaceId, name: "inbox", path: "inbox", noteId: "n_bbbbbbbbbbbbbbbbbbbb",
          role: "inbox", kind: "folder", observedAt: Date.now(),
        });
        if (scenario === "late") await ctx.db.insert("nodes", {
          workspaceId, name: "Meetings", path: "Meetings", noteId: "n_cccccccccccccccccccc",
          kind: "folder", observedAt: Date.now(), access: { base: "team" },
        });
      });
      const layout = { workspaceId, kind: "personal" as const, folders: ["inbox"], attempt: 0 };
      await t.mutation(internal.functions.nodesPrivacy.scaffoldFolderDefaults, layout);
      if (scenario !== "incomplete") {
        await t.mutation(internal.functions.nodesPrivacy.scaffoldFolderDefaults, { ...layout, freshLayout: true });
      }
      const [workspace, all] = await t.run(async ctx => Promise.all([
        ctx.db.get(workspaceId),
        ctx.db.query("nodes").withIndex("by_workspace_path", q => q.eq("workspaceId", workspaceId)).collect(),
      ]));
      const rows = all.filter(r => r.name !== "inbox");
      expect(workspace?.meetingsSetupPending).toBeUndefined();
      expect(workspace?.meetingsFolder).toBe((scenario === "fresh" || scenario === "duplicate") ? "meetings" : scenario === "chosen" ? "my-calls" : undefined);
      if (scenario === "fresh" || scenario === "duplicate") {
        expect(rows).toMatchObject([{ name: "meetings", kind: "folder", role: "meetings", access: { base: "private" } }]);
        expect(rows[0]?.parentId).toBeUndefined();
        const guest = await createUser(t, "guest@example.invalid");
        await addMember(t, workspaceId, guest, "editor");
        await t.run(ctx => ctx.db.patch(workspaceId, { meetingsFolder: "private-name" }));
        const visible = await asUser(t, guest).query(api.functions.workspaces.listMyWorkspaces, {});
        expect(visible.find(item => item.workspaceId === workspaceId)?.meetingsFolder).toBeUndefined();
      } else if (scenario === "collision" || scenario === "late") {
        expect(rows).toMatchObject([{ name: "Meetings", access: { base: "team" } }]);
        expect(rows[0]?.role).toBeUndefined();
      } else expect(rows).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);
