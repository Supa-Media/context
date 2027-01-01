/**
 * The workspaces a group chat's turn may take somebody off something in, which Tex asks for by itself
 * (`functions/textGroupsMarked.ts`).
 *
 * Sabotage, confirmed to fail here: leave out the pinned workspace for a chat with a home.
 */

import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import { pinnedWorld } from "./pinnedReaders.helpers";

describe("the workspaces a group chat's turn may take somebody off something in", () => {
  test("a chat with a home names the pinned workspace, and one without a home yet does not", async () => {
    const w = await pinnedWorld();
    const keys = { homed: "e".repeat(64), homeless: "f".repeat(64) };
    await w.t.run(async (ctx) => {
      await ctx.db.insert("textGroups", { groupKey: keys.homed, lastSeenAt: 1, homeWords: "amber-brook-cedar" });
      await ctx.db.insert("textGroups", { groupKey: keys.homeless, lastSeenAt: 1 });
    });
    const asked = (groupKey: string) => w.t.query(internal.functions.textGroupsMarked.turnWorkspaces, { groupKey });
    expect(await asked(keys.homed)).toEqual([w.pinned]);
    expect(await asked(keys.homeless)).toEqual([]);
    expect(await asked("d".repeat(64))).toEqual([]);
  });
});
