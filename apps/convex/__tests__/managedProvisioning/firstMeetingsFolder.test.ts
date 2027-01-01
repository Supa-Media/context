import { expect, test, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import { addMember, asUser, createUser, setupTest } from "../fixtures.helpers";
import { stubCloudflare, paidContext, configured } from "./fixtures.helpers";

test.each(["fresh", "adopted", "existing", "chosen", "collision", "duplicate"] as const)(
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
      const first = scenario === "fresh" || scenario === "duplicate";
      expect(await t.mutation(internal.functions.nodesPrivacy.scaffoldFolderDefaults, { workspaceId })).toBe(first);
      expect((await t.run(ctx => ctx.db.get(workspaceId)))?.meetingsSetupPending).toBeUndefined();
      if (!first) return;
      await t.mutation(internal.functions.nodesPrivacy.scaffoldFolderDefaults, { workspaceId, made: true });
      expect((await t.run(ctx => ctx.db.get(workspaceId)))?.meetingsFolder).toBe("meetings");
      expect(await t.mutation(internal.functions.nodesPrivacy.scaffoldFolderDefaults, { workspaceId })).toBe(false);
      // A folder the person chose since is never put back.
      const guest = await createUser(t, "guest@example.invalid");
      await addMember(t, workspaceId, guest, "editor");
      await t.run(ctx => ctx.db.patch(workspaceId, { meetingsFolder: "private-name" }));
      await t.mutation(internal.functions.nodesPrivacy.scaffoldFolderDefaults, { workspaceId, made: true });
      expect((await t.run(ctx => ctx.db.get(workspaceId)))?.meetingsFolder).toBe("private-name");
      const visible = await asUser(t, guest).query(api.functions.workspaces.listMyWorkspaces, {});
      expect(visible.find(item => item.workspaceId === workspaceId)?.meetingsFolder).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  },
);
