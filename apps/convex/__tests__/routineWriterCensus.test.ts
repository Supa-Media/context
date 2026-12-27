/**
 * THE ROUTINE WRITER CENSUS ANSWERS COUNTS, NEVER A NAME (SUPA-464; `functions/routineWriterCensus.ts`).
 *
 * Group routines with and without a writer, made inside and outside the window, and one personal routine that is not
 * a group's. Every value here is fake.
 *
 * Sabotage record: counting personal rows → the counts fail; ignoring the window → `createdInWindow` fails.
 */

import { describe, expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { createUser, createWorkspace, setupTest } from "./fixtures.helpers";

describe("the routine writer census", () => {
  test("counts group routines with no writer, and nothing that names anyone leaves", async () => {
    const t = setupTest();
    const owner = await createUser(t, "owner@example.invalid");
    const shared = await createWorkspace(t, owner, "kiln-co", { kind: "shared", displayName: "Kiln Co" });
    const own = await createWorkspace(t, owner, "kiln-own", { kind: "personal" });
    const add = (workspaceId: Id<"workspaces">, name: string, lastOutcome?: string) =>
      t.run(async (ctx) => {
        await ctx.db.insert("routines", {
          workspaceId,
          path: `routines/daily/${name}.md`,
          cadence: { every: 1, unit: "day" },
          paused: false,
          send: "text",
          to: [],
          writerUserId: owner,
          writerSource: lastOutcome === undefined ? "signal" : "fallback",
          nextRunAt: null,
          ...(lastOutcome === undefined ? {} : { lastOutcome }),
          updatedAt: 1,
        });
      });
    await add(shared, "orbit", "writer_unknown");
    await add(shared, "moss");
    await add(own, "lamp", "writer_unknown");

    const now = await t.query(internal.functions.routineWriterCensus.run, { since: Date.now() - 60_000 });
    expect(now).toMatchObject({ groupRoutines: 2, unknown: 1, createdInWindow: 2, unknownCreatedInWindow: 1, capped: false, windowOver: false });
    const later = await t.query(internal.functions.routineWriterCensus.run, { since: Date.now() + 60_000 });
    expect(later).toMatchObject({ groupRoutines: 2, unknown: 1, createdInWindow: 0, unknownCreatedInWindow: 0 });
    expect(JSON.stringify(now)).not.toMatch(/routines\/|kiln|orbit|moss|@/);
  });
});
