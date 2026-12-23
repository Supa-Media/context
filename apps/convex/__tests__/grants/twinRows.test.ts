/**
 * A trashed row and a live one at one path, both with a setting: what a folder moved onto a trashed folder's name can
 * leave beneath it. `renderAccess` throws on the second, which failed the whole Shared with me list, and a failed list
 * took the app down (2026-12-22). `onePerPath` (`lib/nodes/accessRows.ts`) leaves one row there, never the wider guess.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });
import { api } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { asUser } from "../fixtures.helpers";
import { grantUser, PLAN, world } from "./outsider.helpers";
import { refreshSnapshot } from "../../functions/lib/nodes/accessBackfill";
import { onePerPath } from "../../functions/lib/nodes/accessRows";
import type { AccessRow } from "../../functions/lib/nodes/rowAccess";

afterEach(() => vi.unstubAllGlobals());

const row = (noteId: string, base: "private" | "team", grantees: AccessRow["grantees"] = []): AccessRow => ({ path: "twin", noteId, kind: "folder", base, grantees });
const KOLA = { kind: "user" as const, id: "u_kola", role: "edit" as const };

describe("two rows with a setting at one path", () => {
  test("Shared with me still answers, from the scan and from a snapshot stored with both", async () => {
    const w = await world();
    await grantUser(w, PLAN, w.kola);
    const list = () => asUser(w.t, w.kola).query(api.functions.shares.listSharedWithMe, {});
    const ids = await w.t.run(async (ctx) => {
      const made: Id<"nodes">[] = [];
      for (const goneAt of [1, undefined]) {
        made.push(await ctx.db.insert("nodes", { workspaceId: w.ws, path: "twin", name: "twin", kind: "folder", observedAt: 1, goneAt, access: { base: "private" } } as never));
      }
      await refreshSnapshot(ctx as never, w.ws);
      return made;
    });
    expect(await list()).toHaveLength(1);

    await w.t.run(async (ctx) => {
      const state = (await ctx.db.query("nodeAccessState").withIndex("by_workspace", (q) => q.eq("workspaceId", w.ws)).unique())!;
      const others = state.snapshot!.filter((entry) => entry.path !== "twin");
      const twins = ids.map((id) => ({ path: "twin", noteId: id as string, kind: "folder" as const, base: "private" as const, grantees: [] }));
      await ctx.db.patch(state._id, { snapshot: [...others, ...twins] });
    });
    expect(await list()).toHaveLength(1);
  });

  test("the live row decides, in either order: a trashed row's wider setting opens nothing", () => {
    const gone = new Set(["old"]);
    const live = row("new", "private");
    const old = row("old", "team", [KOLA]);
    expect(onePerPath([old, live], gone)).toEqual([live]);
    expect(onePerPath([live, old], gone)).toEqual([live]);
  });

  test("with nothing to say which is live, or both trashed, the path is closed and names nobody", () => {
    const rows = [row("a", "team", [KOLA]), row("b", "private")];
    for (const gone of [new Set<string>(), new Set(["a", "b"])]) {
      expect(onePerPath(rows, gone)).toEqual([{ ...rows[0], base: "private", grantees: [] }]);
    }
  });

  test("a file and a folder of one name are two paths, and rows with no twin are untouched", () => {
    const rows = [row("a", "team"), { ...row("b", "team"), kind: "file" as const }];
    expect(onePerPath(rows)).toBe(rows);
  });
});
