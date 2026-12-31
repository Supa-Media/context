/**
 * A CROSS-CONTEXT MOVE THROUGH THE WHOLE STACK, AGAINST TWO REAL BUCKETS.
 *
 * `contextMove.test.ts` drives the three engine functions directly and
 * `contextMoves.test.ts` proves who may start one. Neither runs the thing that
 * actually ships: the public action, the credential barrier opening **two
 * different workspaces' bindings in turn**, the scheduled pass chain, and the
 * row a person watches. Those are the parts where a mistake looks like nothing
 * at all — a move that never schedules, a pass that opens the wrong bucket, a
 * chain that stops one batch short and leaves half a folder in each context.
 *
 * So this one is end to end: two S3-speaking in-memory buckets behind one
 * `fetch`, two workspaces with real encrypted bindings, and the move run to
 * completion through `startContextMove` and the scheduler.
 *
 * What it is here to catch, in order of how bad it is:
 *
 *  - **Half a folder in each context.** A chain that stops early is the worst
 *    outcome this feature has, and it is invisible to any test that moves
 *    fewer objects than one batch carries. The folder here is deliberately
 *    larger than a single batch.
 *  - **The wrong bucket.** Two bindings, two credentials, one barrier. A
 *    source key written into the source, or the destination read as the
 *    source, would pass every single-bucket test in this suite.
 *  - **A source left behind.** Copy-then-delete means the failure mode is a
 *    duplicate, and a duplicate reads as success from the destination alone.
 */

import { describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { asUser, drainScheduled, type TestConvex } from "./fixtures.helpers";
import {
  bodyOfRow,
  liveFileAt,
  liveFilesUnder,
  pair as pairOf,
  writeAs,
} from "./contextMove.helpers";
import { nodeAt as treeNodeAt } from "../functions/lib/nodes/paths";
import { rowsAsRead } from "./nodes/treeRows.helpers";

vi.mock("../functions/lib/nodes/objectMoves", async () => await import("./objectOnRows.helpers"));

// Durable lifecycle writes add real SigV4/crypto requests per note. Keep this
// multi-batch integration test bounded without the unit-suite 5-second ceiling.
/*
  The whole suite twice: carried by this deployment, as a self-hosted one
  without a mover does, and by the gateway's mover, which is what ours runs.
*/
/** The access setting of every live row in a workspace that carries one: `path` to its base tier. */
async function accessRowsOf(t: TestConvex, workspaceId: Id<"workspaces">): Promise<Record<string, string>> {
  return await t.run(async (ctx) => {
    const rows = await rowsAsRead(ctx, workspaceId);
    const access: Record<string, string> = {};
    for (const row of rows) {
      if (row.goneAt === undefined && row.access !== undefined) access[row.path] = row.access.base;
    }
    return access;
  });
}

/** The row at `path` in a workspace, live or gone, or `null`. */
async function rowAt(
  t: TestConvex,
  workspaceId: Id<"workspaces">,
  path: string,
) {
  return await t.run(
    async (ctx) => (await treeNodeAt(ctx.db, workspaceId, path)) ?? null,
  );
}

describe.each([
  { carrier: "this deployment, no mover configured", mover: false },
  { carrier: "this deployment, with the gateway's mover configured", mover: true },
])("a folder moved from one context into another, carried by $carrier", { timeout: 30_000 }, ({ mover }) => {
  const pair = (options: Parameters<typeof pairOf>[0] = {}) => pairOf({ ...options, mover });

  test("arrives whole, leaves nothing behind, and takes more than one batch", async () => {
    const p = await pair({ notes: 55 });

    const { moveId } = await asUser(p.t, p.mover).action(
      api.functions.contextMoves.startContextMove,
      {
        sourceWorkspaceId: p.from,
        from: "1-projects/acme",
        destinationWorkspaceId: p.to,
        to: "work/acme",
      },
    );
    await drainScheduled(p.t);

    const row = await p.t.run((ctx) => ctx.db.get(moveId));
    expect([row?.status, row?.error]).toEqual(["complete", undefined]);
    expect(row?.movedObjects).toBe(55);
    expect(row?.skipped).toEqual([]);
    // Keyed ends are never handed to the gateway's mover, which carries bucket paths only.
    expect(p.opened).toEqual([]);

    // Every note is in the destination, under the new prefix, with its body at its own key.
    expect((await liveFilesUnder(p.t, p.to, "work/acme/")).length).toBe(55);
    expect(bodyOfRow(p.destination, await liveFileAt(p.t, p.to, "work/acme/note-000.md"))).toBe("# 0\n");
    expect(bodyOfRow(p.destination, await liveFileAt(p.t, p.to, "work/acme/note-054.md"))).toBe("# 54\n");

    // And none is live in the source. A copy-then-delete that skipped the delete
    // reads as a complete move from the destination alone.
    expect(await liveFilesUnder(p.t, p.from, "1-projects/acme/")).toEqual([]);
    expect((await liveFilesUnder(p.t, p.from, ".context/trash/")).length).toBe(55);
    // The source's bytes stay at their keys (the trash restores them): no note's key is deleted.
    expect(p.source.requests.some((request) => request.method === "DELETE" && request.key.startsWith("notes/"))).toBe(false);
    // What was outside the folder is untouched, in both contexts.
    expect(await liveFileAt(p.t, p.from, "1-projects/README.md")).not.toBeNull();
    expect(await liveFileAt(p.t, p.to, "work/README.md")).not.toBeNull();
  });

  test("a folder bigger than one pass keeps going across scheduled passes", async () => {
    /*
      ONE PASS IS NOT THE UNIT; THE MOVE IS.

      A pass carries `BATCHES_PER_PASS` batches and then hands on to the next by
      scheduling itself. Fifty-five notes fit in one pass, so every other test
      in this file passes with the hand-on deleted — measured, not assumed — and
      the property the whole feature is for ("it should work even for large
      moves") would have had no test at all.

      Two hundred and fifty is over that line. It is the slowest test in this
      file and it is the one worth the seconds: a chain that stops one pass
      short leaves half a folder in each context, which is the worst outcome
      this feature has and the one nobody would notice from the destination.
    */
    const p = await pair({ notes: 250, into: "own" });

    const { moveId } = await asUser(p.t, p.mover).action(
      api.functions.contextMoves.startContextMove,
      {
        sourceWorkspaceId: p.from,
        from: "1-projects/acme",
        destinationWorkspaceId: p.to,
        to: "work/acme",
      },
    );
    await drainScheduled(p.t);

    const row = await p.t.run((ctx) => ctx.db.get(moveId));
    // Not merely "not failed": a move that ran out of passes and stopped
    // rescheduling sits at `moving` forever, which is the state a person cannot
    // tell from a slow one.
    expect([row?.status, row?.error]).toEqual(["complete", undefined]);
    expect(row?.movedObjects).toBe(250);
    expect((await liveFilesUnder(p.t, p.to, "work/acme/")).length).toBe(250);
    expect(await liveFilesUnder(p.t, p.from, "1-projects/acme/")).toEqual([]);
    // Measured in this suite: about 100 seconds per arm for 250 notes, against about 5 for 55.
  }, 300_000);

  test("a note encrypted to its own context stays there, named", async () => {
    const p = await pair({ notes: 2, into: "own" });
    await writeAs(p, p.mover, p.from, "1-projects/acme/secret.md", "---\ncontext_encryption: v1\n---\n\nAAAAAAAAAAAAAAAA\n");

    const { moveId } = await asUser(p.t, p.mover).action(api.functions.contextMoves.startContextMove, {
      sourceWorkspaceId: p.from,
      from: "1-projects/acme",
      destinationWorkspaceId: p.to,
      to: "work/acme",
    });
    await drainScheduled(p.t);

    const row = await p.t.run((ctx) => ctx.db.get(moveId));
    expect([row?.status, row?.error, row?.movedObjects]).toEqual(["complete", undefined, 2]);
    expect(row?.skipped).toEqual([{ path: "1-projects/acme/secret.md", reason: "encrypted" }]);
    expect((await liveFilesUnder(p.t, p.from, "1-projects/acme/")).map((row) => row.path)).toEqual(["1-projects/acme/secret.md"]);
    expect(await liveFileAt(p.t, p.to, "work/acme/secret.md")).toBeNull();
  });

  test("the source's rows forget the folder and the destination's are untouched", async () => {
    // Into a context the mover owns, where both ends are private: nothing needs
    // narrowing, so the destination's access rows must not be touched at all. A
    // move that churns the access rows on every batch is a move that rewrites the
    // access map of a context it is only passing through.
    const p = await pair({ notes: 3, into: "own" });
    const destinationAccessBefore = await accessRowsOf(p.t, p.to);

    const { moveId } = await asUser(p.t, p.mover).action(
      api.functions.contextMoves.startContextMove,
      {
        sourceWorkspaceId: p.from,
        from: "1-projects/acme",
        destinationWorkspaceId: p.to,
        to: "work/acme",
      },
    );
    await drainScheduled(p.t);

    /*
      The outcome first, and it is not ceremony: without it this test passes
      over a move that never happened — untouched access rows are exactly what a
      refusal leaves behind too. Measured: hardcoding the destination scope back
      to `team` (the defect the re-derivation above fixed) left every assertion
      below green.
    */
    const row = await p.t.run((ctx) => ctx.db.get(moveId));
    expect([row?.status, row?.error]).toEqual(["complete", undefined]);
    expect((await liveFilesUnder(p.t, p.to, "work/acme/")).length).toBe(3);

    expect(await accessRowsOf(p.t, p.to)).toEqual(destinationAccessBefore);
    // The source forgets the folder: its row no longer carries an access setting.
    expect((await rowAt(p.t, p.from, "1-projects/acme"))?.access).toBeUndefined();
  });

  test("it is recorded in the source context's audit trail, with both paths", async () => {
    const p = await pair({ notes: 2 });

    await asUser(p.t, p.mover).action(api.functions.contextMoves.startContextMove, {
      sourceWorkspaceId: p.from,
      from: "1-projects/acme",
      destinationWorkspaceId: p.to,
      to: "work/acme",
    });
    await drainScheduled(p.t);

    const events = await p.t.run((ctx) =>
      ctx.db
        .query("auditEvents")
        .filter((q) => q.eq(q.field("workspaceId"), p.from))
        .collect(),
    );
    const move = events.find((event) => event.action === "file.moveOut");
    expect(move?.actorUserId).toBe(p.mover);
    expect(move?.paths).toEqual(["1-projects/acme", "work/acme"]);
    expect(move?.details?.objects).toBe(2);
  });

  test("the destination's own audit trail records what landed in it", async () => {
    const p = await pair({ notes: 2 });

    await asUser(p.t, p.mover).action(api.functions.contextMoves.startContextMove, {
      sourceWorkspaceId: p.from,
      from: "1-projects/acme",
      destinationWorkspaceId: p.to,
      to: "work/acme",
    });
    await drainScheduled(p.t);

    /*
      The mover is an EDITOR here, not the owner. Everything else an editor
      writes into somebody's context leaves a row in that context's audit
      trail; a move carrying an unbounded number of notes in from elsewhere
      left nothing, and `listContextMoves` is indexed by source, so the
      destination's owner had no record of it anywhere.
    */
    const events = await p.t.run((ctx) =>
      ctx.db
        .query("auditEvents")
        .filter((q) => q.eq(q.field("workspaceId"), p.to))
        .collect(),
    );
    const landed = events.find((event) => event.action === "file.moveIn");
    expect(landed?.actorUserId).toBe(p.mover);
    expect(landed?.details?.objects).toBe(2);
    // The destination path only. The source path names a folder in a context
    // this trail's readers have nothing to do with, and an audit row is a
    // record of what happened HERE.
    expect(landed?.paths).toEqual(["work/acme"]);
  });

  test("an owner's private note stays private in a shared destination", async () => {
    const p = await pair({ notes: 1, into: "shared" });

    await asUser(p.t, p.mover).action(api.functions.contextMoves.startContextMove, {
      sourceWorkspaceId: p.from,
      from: "1-projects/acme",
      destinationWorkspaceId: p.to,
      to: "work/acme",
    });
    await drainScheduled(p.t);

    /*
      `work` defaults to `team` in a shared context, so inheritance alone would
      publish this note to everybody in @bee-context the moment it landed. The
      note's own row has to carry an exception for it, and the whole path from the
      source's `private` to that exception runs through two buckets and three
      barrier calls — which is why it is asserted here as well as in the
      engine's own suite.
    */
    expect((await rowAt(p.t, p.to, "work/acme/note-000.md"))?.access).toEqual({ base: "private" });
  });

  test("a move onto a folder the destination already has lands beside it, and the two are never merged", async () => {
    const p = await pair({ notes: 4 });
    await writeAs(p, p.mover, p.to, "work/acme/theirs.md", "# theirs\n");

    const { moveId } = await asUser(p.t, p.mover).action(
      api.functions.contextMoves.startContextMove,
      {
        sourceWorkspaceId: p.from,
        from: "1-projects/acme",
        destinationWorkspaceId: p.to,
        to: "work/acme",
      },
    );
    await drainScheduled(p.t);

    const row = await p.t.run((ctx) => ctx.db.get(moveId));
    expect([row?.status, row?.movedObjects, row?.to]).toEqual(["complete", 4, "work/acme-2"]);
    expect(await liveFilesUnder(p.t, p.from, "1-projects/acme/")).toEqual([]);
    expect(await liveFilesUnder(p.t, p.to, "work/acme-2/")).toHaveLength(4);
    expect((await liveFilesUnder(p.t, p.to, "work/acme/")).map((row) => row.path)).toEqual(["work/acme/theirs.md"]);
  });

  test("a move of a path that is not there fails rather than reporting success", async () => {
    const p = await pair({ notes: 1 });

    const { moveId } = await asUser(p.t, p.mover).action(
      api.functions.contextMoves.startContextMove,
      {
        sourceWorkspaceId: p.from,
        from: "1-projects/nothing-here",
        destinationWorkspaceId: p.to,
        to: "work/nothing-here",
      },
    );
    await drainScheduled(p.t);

    const row = await p.t.run((ctx) => ctx.db.get(moveId));
    // "Moved 0 notes to @bee-context" over a path that never existed sends
    // somebody looking for a note in a context it was never in.
    expect(row?.status).toBe("failed");
    expect(row?.error).toBe("It was already gone.");
  });

  test("a stopped move picks up where it left off rather than starting again", async () => {
    /*
      Into a context the mover owns, so the half-finished state below can be
      staged by hand without also having to unpick the destination's access rows.
      Between two private-default contexts a move writes no access exceptions at all,
      which is what makes "put three of them back" a state the product could
      really be in rather than one only a test can build.
    */
    const p = await pair({ notes: 6, into: "own" });
    const { moveId } = await asUser(p.t, p.mover).action(
      api.functions.contextMoves.startContextMove,
      {
        sourceWorkspaceId: p.from,
        from: "1-projects/acme",
        destinationWorkspaceId: p.to,
        to: "work/acme",
      },
    );
    await drainScheduled(p.t);
    expect(await p.t.run(async (ctx) => (await ctx.db.get(moveId))?.status)).toBe("complete");

    // Put three of them back in the source, as a half-finished move leaves them:
    // each moves back through the product, so both trees are what a real pass left.
    for (let index = 0; index < 3; index += 1) {
      const name = `note-${String(index).padStart(3, "0")}.md`;
      await asUser(p.t, p.mover).action(api.functions.contextMoves.startContextMove, {
        sourceWorkspaceId: p.to,
        from: `work/acme/${name}`,
        destinationWorkspaceId: p.from,
        to: `1-projects/acme/${name}`,
      });
      await drainScheduled(p.t);
    }
    // And the row is marked failed the way a dead pass does.
    await p.t.run((ctx) =>
      ctx.db.patch(moveId, { status: "failed", movedObjects: 3, error: "stopped" }),
    );

    await asUser(p.t, p.mover).action(api.functions.contextMoves.resumeContextMove, { moveId });
    await drainScheduled(p.t);

    const row = await p.t.run((ctx) => ctx.db.get(moveId));
    expect([row?.status, row?.error]).toEqual(["complete", undefined]);
    // Six in total, not nine: the three that had already crossed are not
    // counted twice, because they are not in the source to be found.
    expect(row?.movedObjects).toBe(6);
    expect(await liveFilesUnder(p.t, p.from, "1-projects/acme/")).toEqual([]);
    expect((await liveFilesUnder(p.t, p.to, "work/acme/")).length).toBe(6);
  });
});
