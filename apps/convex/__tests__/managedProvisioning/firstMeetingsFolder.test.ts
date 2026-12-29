import { expect, test, vi } from "vitest";
import { internal } from "../../_generated/api";
import { setupTest } from "../fixtures.helpers";
import { stubCloudflare, paidContext, configured } from "./fixtures.helpers";

test.each(["fresh", "adopted", "existing", "chosen", "collision"] as const)(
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
      await t.action(internal.functions.managedProvisioning.provisionManagedStorage, { workspaceId });
      const [workspace, rows] = await t.run(async ctx => Promise.all([
        ctx.db.get(workspaceId),
        ctx.db.query("nodes").withIndex("by_workspace_path", q => q.eq("workspaceId", workspaceId)).collect(),
      ]));
      expect(workspace?.meetingsSetupPending).toBeUndefined();
      expect(workspace?.meetingsFolder).toBe(scenario === "fresh" ? "meetings" : scenario === "chosen" ? "my-calls" : undefined);
      if (scenario === "fresh") {
        expect(rows).toMatchObject([{ name: "meetings", kind: "folder", role: "meetings", access: { base: "private" } }]);
        expect(rows[0]?.parentId).toBeUndefined();
      } else if (scenario === "collision") {
        expect(rows).toMatchObject([{ name: "Meetings", access: { base: "team" } }]);
        expect(rows[0]?.role).toBeUndefined();
      } else expect(rows).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);
