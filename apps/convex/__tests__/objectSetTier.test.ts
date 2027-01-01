/**
 * A base the control plane sets by itself is set in the workspace object (`lib/nodes/objectTreeStore.ts`
 * `objectSetTier`), which is what every read is judged by: a file operation's own narrowing, and the folder a website
 * opens when it is turned on. Until 2026-12-31 both were written on Convex's rows, which nothing reads.
 *
 * Sabotage, each failing a case here: answer `ok` without asking the object, drop `expectedRow` from
 * `publishRowsDefault` (a folder its owner closed is opened), treat a silent object as settled.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { workspaceFacts } from "../../mcp/src/workspaceStore/facts.js";
import { storePrivacyAuthority } from "../functions/lib/nodes/storeAuthority";
import { ensureWebsitePublicationRule } from "../functions/lib/websites/publication";
import { holdsAll, objectHomeWorkspace } from "./objectHomeWorkspace.helpers";
import { actionCtx } from "./objectTreeWorld.helpers";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function onObject() {
  const w = await objectHomeWorkspace();
  await holdsAll(w);
  const held = w.stores.get(`workspace:${w.workspaceId}`)!;
  Object.assign(held, { facts: workspaceFacts(held.sql, held.objects) });
  const ctx = actionCtx(w.t);
  const rules = async () => (await storePrivacyAuthority(ctx, w.workspaceId)).rules;
  const folder = async (prefix: string) => (await rules()).folders.find((rule) => rule.prefix === prefix)?.visibility;
  return { ...w, held, ctx, rules, folder };
}

describe("a file operation's own narrowing", () => {
  test("lands in the object, for a note that is there and for one about to be", async () => {
    const { ctx, workspaceId, rules } = await onObject();
    const authority = await storePrivacyAuthority(ctx, workspaceId);
    expect(await authority.setAccess({ path: "1-projects", base: "team", kind: "folder" })).toMatchObject({ ok: true });
    for (const path of ["1-projects/plan.md", "1-projects/answers.csv"]) {
      expect(await authority.setAccess({ path, base: "private", saw: "team" })).toMatchObject({ ok: true });
      expect((await rules()).notes).toContainEqual({ path, visibility: "private" });
    }
    // A list is never an operation's to change.
    expect(await authority.setAccess({ path: "1-projects/plan.md", base: "private", grantees: [] })).toEqual({ ok: false, code: "INVALID" });
  });

  test("is no success where the object does not answer", async () => {
    const { ctx, workspaceId, fail } = await onObject();
    const authority = await storePrivacyAuthority(ctx, workspaceId);
    fail(["ws.write.access"]);
    await expect(authority.setAccess({ path: "1-projects/plan.md", base: "private" })).rejects.toThrow();
  });
});

describe("a website turned on", () => {
  test("opens its folder to the workspace in the object, and says so once", async () => {
    const { t, ctx, workspaceId, owner, held, folder } = await onObject();
    held.rows.put([{ id: "site", path: "website", kind: "folder", at: Date.now() + 1000 }]);
    const turnOn = () => ensureWebsitePublicationRule(ctx, { workspaceId, actorUserId: owner, actorName: "owner" });
    await turnOn();
    expect(await folder("website")).toBe("team");
    await turnOn();
    const lines = await t.run(async (c) => (await c.db.query("auditEvents").collect()).filter((event) => event.action === "visibility.folder"));
    expect(lines).toHaveLength(1);
  });

  test("leaves a folder its owner closed", async () => {
    const { ctx, workspaceId, owner, held, folder } = await onObject();
    held.rows.put([{ id: "site", path: "website", kind: "folder", at: Date.now() + 1000 }]);
    await (await storePrivacyAuthority(ctx, workspaceId)).setAccess({ path: "website", base: "private", kind: "folder" });
    await ensureWebsitePublicationRule(ctx, { workspaceId, actorUserId: owner });
    expect(await folder("website")).toBe("private");
  });

  test("is not settled by an object that does not answer, nor repaired for nobody", async () => {
    const { ctx, workspaceId, owner, fail } = await onObject();
    await expect(ensureWebsitePublicationRule(ctx, { workspaceId })).rejects.toThrow("PUBLICATION_REPAIR_NO_OWNER");
    fail(["ws.write.access"]);
    await expect(ensureWebsitePublicationRule(ctx, { workspaceId, actorUserId: owner })).rejects.toThrow();
  });
});
