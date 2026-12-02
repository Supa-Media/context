/**
 * The pin reach census (`functions/pinReachCensus.ts`) counts what an account reaching `@context-lc` through the pin
 * alone can read there. These tests hold it to the real read path: on the same fake pinned workspace the pinned-reader
 * suite uses, the notes it counts as visible are exactly the notes `runFileOperation` shows a pin reader, before the
 * migration and after it, and a note under a folder that holds people's words is counted as sensitive the moment it
 * is opened to every account.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. Judging every reader by the member's rules (`"member"` in place of the guest audience) → "after the migration"
 *     fails: the census counts no guide, since the guest mark shuts `team` under a member's rendering.
 *  2. Dropping the guest names (an empty set to `canSee`) → "before the migration" still passes (none exist yet), and
 *     "after the migration" fails: the census counts the team notes a pin reader cannot read.
 *
 * Every value here is fake. This repository is public.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../_generated/api";
import { pinReach } from "../functions/pinReachCensus";
import { OLD_BUG, migrate, pinnedWorld, setRow, visibleToPerson, type PinnedWorld } from "./pinnedReaders.helpers";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function census(w: PinnedWorld) {
  return await w.t.query(internal.functions.pinReachCensus.run, {});
}

async function visibleCount(w: PinnedWorld): Promise<number> {
  // Only the notes the fixture seeds; the census also walks `index.md` and the form's response file.
  return (await visibleToPerson(w, w.sayo)).length;
}

describe("pin reach census", () => {
  test("no pinned workspace: says so and nothing else", async () => {
    const w = await pinnedWorld();
    await w.t.run(async (ctx) => {
      const pinned = await ctx.db.get(w.pinned);
      await ctx.db.patch(w.pinned, { slug: `${pinned!.slug}-gone` });
    });
    expect(await census(w)).toEqual({ pinned: false });
  });

  test("before the migration: a pin reader reads every team note, the old bug report included", async () => {
    const w = await pinnedWorld();
    const answer = await census(w);
    if (!answer.pinned) throw new Error("pinned workspace missing");
    expect(answer.switchOn).toBe(false);
    expect(answer.sensitive["areas/tex-bugs"]).toBe(1);
    expect(answer.byTop.guides).toBeGreaterThan(0);
    expect(answer.byTop["1-projects"]).toBeUndefined();
  });

  test("after the migration: the census counts exactly what the read path shows a pin reader", async () => {
    const w = await pinnedWorld();
    await migrate(w);
    const answer = await census(w);
    if (!answer.pinned) throw new Error("pinned workspace missing");
    expect(answer.switchOn).toBe(true);
    expect(answer.switchDone).toBe(true);
    expect(Object.values(answer.sensitive).every((count) => count === 0)).toBe(true);
    expect(answer.byTop.areas).toBeUndefined();
    expect(answer.byTop["1-projects"]).toBeUndefined();
    // The read path, over the fixture's notes, sees the guides; the census counts the same guides.
    expect(answer.byTop.guides).toBe(await visibleCount(w));
  });

  test("a note opened to every account under a folder that holds people's words is counted as sensitive", async () => {
    const w = await pinnedWorld();
    await migrate(w);
    await setRow(w, OLD_BUG, "team", [{ kind: "accounts", role: "view" }]);
    const answer = await census(w);
    if (!answer.pinned) throw new Error("pinned workspace missing");
    expect(answer.sensitive["areas/tex-bugs"]).toBe(1);
    expect(await visibleToPerson(w, w.sayo)).toContain(OLD_BUG);
  });

  test("the answer names no note and no id", async () => {
    const w = await pinnedWorld();
    await migrate(w);
    const text = JSON.stringify(await w.t.run(async (ctx) => await pinReach(ctx)));
    expect(text).not.toMatch(/\.md/);
    expect(text).not.toContain(w.pinned);
    expect(text).not.toContain(w.sayo);
  });

  /**
   * The walk stops at `MAX_ROWS` and says so. A census that stopped short counted part of the workspace, so its zero
   * for a sensitive folder is not an answer — and the job that reads the census is where that has to be refused,
   * because the census itself is only counts. Without this the job passes green on a truncated count.
   */
  test("the job refuses a truncated census rather than passing on a partial count", () => {
    const workflow = readFileSync(path.join(__dirname, "..", "..", "..", ".github", "workflows", "pin-reach-census.yml"), "utf8");
    expect(workflow).toMatch(/\.truncated/);
  });
});
