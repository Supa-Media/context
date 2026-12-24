/**
 * `shares.grants-from-object` (SUPA-93 step 2): an outsider's grant read judged by the workspace object
 * (`functions/lib/grants/grantsFromObject.ts`, `grantReader.objectPlanOf`). Proves: the flag off, a workspace not on its
 * object and the reserved reviewer all leave the decision to Convex; an object that refuses a grant refuses it, whatever
 * Convex's rows say; an object that declines or cannot be reached falls back to Convex while its copy is kept and
 * refuses once the copy has stopped; a folder listing the object cut short is not served; edit is only ever for a file.
 *
 * Sabotage record (each broken by hand, the named test failed, then restored):
 *  - `declined` always `{answer: "convex"}` → "once the copy has stopped, an object that cannot answer refuses".
 *  - `view === null` returning `convex` → "an object that refuses the grant refuses it".
 *  - dropping the `plan === null` check → "the flag off leaves it to Convex".
 */

import { describe, expect, test, vi } from "vitest";
import type { Id } from "../_generated/dataModel";

const call = vi.fn();
vi.mock("../functions/lib/rowWatch/objectDoor", () => ({ objectDoor: () => call }));

import { grantFromObject } from "../functions/lib/grants/grantsFromObject";

const PLAN = { stale: false, emails: ["o@example.test"], blocked: [] as string[], reviewer: false };
const ids = { userId: "u1" as Id<"users">, workspaceId: "w1" as Id<"workspaces"> };
const ctxWith = (plan: typeof PLAN | null) => ({ runQuery: async () => plan }) as never;
const SEEN = { served: true, view: { path: "plans/a.md", kind: "file", noteId: "n1", names: ["@#n1"], mayEdit: false } };

describe("a grant judged by the object", () => {
  test("the flag off, or a workspace not on its object, leaves it to Convex; so does the reserved reviewer", async () => {
    call.mockReset();
    expect(await grantFromObject(ctxWith(null), { ...ids, noteId: "n1", list: false })).toEqual({ answer: "convex" });
    expect(await grantFromObject(ctxWith({ ...PLAN, reviewer: true }), { ...ids, noteId: "n1", list: false })).toEqual({ answer: "convex" });
    expect(call).not.toHaveBeenCalled();
  });

  test("an object that opens the grant gives its path, names and edit, and is told who the reader is", async () => {
    call.mockReset().mockResolvedValue({ ...SEEN, view: { ...SEEN.view, mayEdit: true } });
    const out = await grantFromObject(ctxWith({ ...PLAN, blocked: ["b1"] }), { ...ids, noteId: "n1", list: false });
    expect(out).toEqual({ answer: "granted", grant: { path: "plans/a.md", kind: "file", names: ["@#n1"], canEdit: true, entries: null } });
    expect(call).toHaveBeenCalledWith("ws.grants.view", { userId: "u1", emails: ["o@example.test"], blocked: ["b1"], noteId: "n1" });
  });

  test("an object that refuses the grant refuses it, whatever Convex's rows say", async () => {
    call.mockReset().mockResolvedValue({ served: true, view: null });
    expect(await grantFromObject(ctxWith(PLAN), { ...ids, path: "plans/a.md", list: false })).toEqual({ answer: "refused" });
  });

  test("an object that declines or cannot be reached falls back to Convex while its copy is kept", async () => {
    call.mockReset().mockResolvedValue({ served: false });
    expect(await grantFromObject(ctxWith(PLAN), { ...ids, noteId: "n1", list: false })).toEqual({ answer: "convex" });
    call.mockReset().mockRejectedValue(new Error("down"));
    expect(await grantFromObject(ctxWith(PLAN), { ...ids, noteId: "n1", list: false })).toEqual({ answer: "convex" });
  });

  test("once the copy has stopped, an object that cannot answer refuses", async () => {
    const stale = { ...PLAN, stale: true };
    call.mockReset().mockResolvedValue({ served: false });
    expect(await grantFromObject(ctxWith(stale), { ...ids, noteId: "n1", list: false })).toEqual({ answer: "refused" });
    call.mockReset().mockRejectedValue(new Error("down"));
    expect(await grantFromObject(ctxWith(stale), { ...ids, noteId: "n1", list: false })).toEqual({ answer: "refused" });
  });

  test("a folder listing carries the object's entries; one it cut short is not served", async () => {
    const folder = { path: "plans", kind: "folder", noteId: "f1", names: ["@#f1"], mayEdit: false };
    const entries = [{ path: "plans/a.md", name: "a.md", kind: "file" }];
    call.mockReset().mockResolvedValue({ served: true, view: { ...folder, entries, more: false } });
    const out = await grantFromObject(ctxWith(PLAN), { ...ids, noteId: "f1", list: true });
    expect(out).toMatchObject({ answer: "granted", grant: { kind: "folder", canEdit: false, entries } });
    expect(call).toHaveBeenCalledWith("ws.grants.view", expect.objectContaining({ list: true }));
    call.mockReset().mockResolvedValue({ served: true, view: { ...folder, entries, more: true } });
    expect(await grantFromObject(ctxWith(PLAN), { ...ids, noteId: "f1", list: true })).toEqual({ answer: "convex" });
    expect(await grantFromObject(ctxWith({ ...PLAN, stale: true }), { ...ids, noteId: "f1", list: true })).toEqual({ answer: "refused" });
  });
});
